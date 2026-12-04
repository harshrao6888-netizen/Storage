import { randomUUID } from 'node:crypto';
import type { AppConfig } from '../config/env.ts';
import type { AuditLog } from '../repositories/auditRepository.ts';
import type {
  DriveItem,
  MetadataStore,
  ProfileDelta,
  WriteResult,
} from '../repositories/metadataRepository.ts';
import type { AuditAction, FileCategory, FileRecord, FolderRecord } from '../types/models.ts';
import { ROOT_FOLDER_ID } from '../types/models.ts';
import { decodeCursor, encodeCursor } from '../utils/cursor.ts';
import { AppError } from '../utils/errors.ts';
import { isOwnedKey, thumbnailObjectKey } from '../utils/s3Keys.ts';
import { extensionOf, sanitizeFileName } from '../validators/fileTypes.ts';
import { toFileDto, type FileDto, type FileService } from './fileService.ts';
import type { ObjectStorage } from './objectStorage.ts';

export interface FolderDto {
  id: string;
  name: string;
  parentId: string;
  createdAt: string;
  updatedAt: string;
}

export interface TrashItemDto {
  type: 'file' | 'folder';
  id: string;
  name: string;
  deletedAt: string;
  originalParentId: string;
  sizeBytes?: number;
  mimeType?: string;
  category?: FileCategory;
}

export type SearchItemDto = ({ type: 'file' } & FileDto) | ({ type: 'folder' } & FolderDto);

export function toFolderDto(f: FolderRecord): FolderDto {
  return {
    id: f.folderId,
    name: f.name,
    parentId: f.parentFolderId,
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
  };
}

function toTrashDto(item: DriveItem): TrashItemDto {
  if (item.kind === 'file') {
    const f = item.file;
    return {
      type: 'file',
      id: f.fileId,
      name: f.displayName,
      deletedAt: f.deletedAt ?? '',
      originalParentId: f.folderId,
      sizeBytes: f.sizeBytes,
      mimeType: f.mimeType,
      category: f.category,
    };
  }
  const d = item.folder;
  return {
    type: 'folder',
    id: d.folderId,
    name: d.name,
    deletedAt: d.deletedAt ?? '',
    originalParentId: d.parentFolderId,
  };
}

const itemId = (i: DriveItem) => (i.kind === 'file' ? i.file.fileId : i.folder.folderId);

/** Folder nesting limit (also bounds every ancestor walk). */
export const MAX_FOLDER_DEPTH = 50;
/** Upper bound for "load every subfolder of one folder" in a single request. */
const MAX_SUBFOLDERS = 1000;
/** Safety bound for cascades (trash / restore / permanent delete) per request. */
const MAX_CASCADE_ITEMS = 20_000;

const CONFLICT = () =>
  new AppError(409, 'CONFLICT', 'This item was changed elsewhere. Refresh and try again.');

export interface DriveServiceDeps {
  config: AppConfig;
  metadata: MetadataStore;
  storage: ObjectStorage;
  audit: AuditLog;
  files: FileService;
  cursorKey: Buffer;
  now?: () => number;
  log?: (event: string, fields: Record<string, unknown>) => void;
}

/**
 * Folders, file organisation, trash and search. Every operation is scoped to the authenticated
 * userId; ids from the request only address items inside that user's partition. Missing,
 * foreign and trashed targets are all "not found".
 */
export class DriveService {
  private readonly d: DriveServiceDeps;
  private readonly now: () => number;

  constructor(deps: DriveServiceDeps) {
    this.d = deps;
    this.now = deps.now ?? Date.now;
  }

  private iso() {
    return new Date(this.now()).toISOString();
  }

  private audit(userId: string, action: AuditAction, resourceId: string) {
    return this.d.audit
      .record({ userId, action, resourceId, result: 'SUCCESS' })
      .catch(() => undefined);
  }

  // ------------------------------------------------------------------ folders

  async getActiveFolder(userId: string, folderId: string): Promise<FolderRecord> {
    const folder = await this.d.metadata.getFolder(userId, folderId);
    if (!folder || folder.deletedAt) throw AppError.notFound('Folder not found.');
    return folder;
  }

  /** Validates a destination ('ROOT' or an active folder of this user). */
  private async assertDestination(userId: string, parentId: string): Promise<void> {
    if (parentId !== ROOT_FOLDER_ID) await this.getActiveFolder(userId, parentId);
  }

  /** Ancestors of a folder from the top down (excluding ROOT, including the folder itself). */
  async lineage(userId: string, folderId: string): Promise<FolderRecord[]> {
    const chain: FolderRecord[] = [];
    const seen = new Set<string>();
    let current: string = folderId;
    while (current !== ROOT_FOLDER_ID) {
      if (seen.has(current) || chain.length >= MAX_FOLDER_DEPTH) {
        // A cycle cannot be created through the API; treat corrupt data as not found.
        throw AppError.notFound('Folder not found.');
      }
      seen.add(current);
      const folder = await this.getActiveFolder(userId, current);
      chain.unshift(folder);
      current = folder.parentFolderId;
    }
    return chain;
  }

  /**
   * Height of a folder's subtree (1 = no subfolders). Bounded breadth-first walk; refuses
   * unreasonably large trees rather than reading them all.
   */
  private async subtreeHeight(userId: string, folderId: string): Promise<number> {
    let level = [folderId];
    let height = 0;
    let visited = 0;
    while (level.length > 0) {
      height++;
      if (height > MAX_FOLDER_DEPTH) break;
      const next: string[] = [];
      for (const id of level) {
        for (const child of await this.allSubfolders(userId, id, 'name', 'asc')) {
          next.push(child.folderId);
          if (++visited > MAX_SUBFOLDERS * 5) {
            throw new AppError(
              409,
              'CONFLICT',
              'This folder contains too many subfolders to move at once.',
            );
          }
        }
      }
      level = next;
    }
    return height;
  }

  async createFolder(userId: string, input: { name: string; parentId: string }) {
    const name = sanitizeFileName(input.name);
    if (!name) throw new AppError(400, 'VALIDATION_FAILED', 'The folder name is not valid.');
    if (input.parentId !== ROOT_FOLDER_ID) {
      const depth = (await this.lineage(userId, input.parentId)).length;
      if (depth >= MAX_FOLDER_DEPTH) {
        throw new AppError(409, 'CONFLICT', 'Folders cannot be nested this deeply.');
      }
    }
    const now = this.iso();
    const folder: FolderRecord = {
      userId,
      folderId: randomUUID(),
      parentFolderId: input.parentId,
      name,
      nameLower: name.toLowerCase(),
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    const created = await this.d.metadata.createFolder(folder, [{ folderId: input.parentId }]);
    if (created === 'CONFLICT') throw AppError.notFound('Folder not found.'); // parent trashed meanwhile
    await this.audit(userId, 'FOLDER_CREATE', folder.folderId);
    return toFolderDto(folder);
  }

  async getFolder(userId: string, folderId: string) {
    const chain = await this.lineage(userId, folderId);
    // ROOT is not a stored folder (its lineage is empty): treat it as not found.
    if (chain.length === 0) throw AppError.notFound('Folder not found.');
    return {
      folder: toFolderDto(chain.at(-1)!),
      breadcrumbs: chain.map((f) => ({ id: f.folderId, name: f.name })),
    };
  }

  private async allSubfolders(
    userId: string,
    parentId: string,
    sort: 'name' | 'date',
    order: 'asc' | 'desc',
  ) {
    const out: FolderRecord[] = [];
    let key: Record<string, unknown> | undefined;
    do {
      const page = await this.d.metadata.listChildren(
        userId,
        parentId,
        { includeFiles: false, sort, order, limit: 200 },
        key,
      );
      for (const item of page.items) if (item.kind === 'folder') out.push(item.folder);
      key = page.lastKey;
    } while (key && out.length < MAX_SUBFOLDERS);
    return out;
  }

  /** Folder view: subfolders (first page only) + a page of files. */
  async contents(
    userId: string,
    folderId: string,
    q: { sort: 'name' | 'date' | 'size'; order: 'asc' | 'desc'; limit: number; cursor?: string },
  ) {
    let folder: FolderDto | null = null;
    let breadcrumbs: { id: string; name: string }[] = [];
    if (folderId !== ROOT_FOLDER_ID) {
      ({ folder, breadcrumbs } = await this.getFolder(userId, folderId));
    }
    const folders = q.cursor
      ? []
      : (
          await this.allSubfolders(userId, folderId, q.sort === 'date' ? 'date' : 'name', q.order)
        ).map(toFolderDto);
    const files = await this.d.files.list(
      userId,
      { sort: q.sort, order: q.order, folderId, limit: q.limit },
      q.cursor,
    );
    return { folder, breadcrumbs, folders, files: files.items, nextCursor: files.nextCursor };
  }

  async listFolders(userId: string, parentId: string) {
    await this.assertDestination(userId, parentId);
    return (await this.allSubfolders(userId, parentId, 'name', 'asc')).map(toFolderDto);
  }

  async updateFolder(
    userId: string,
    folderId: string,
    patch: { name?: string; parentId?: string },
  ) {
    const folder = await this.getActiveFolder(userId, folderId);
    const next: FolderRecord = { ...folder, updatedAt: this.iso(), version: folder.version + 1 };
    let guards: { folderId: string; version: number }[] | undefined;

    if (patch.name !== undefined) {
      const name = sanitizeFileName(patch.name);
      if (!name) throw new AppError(400, 'VALIDATION_FAILED', 'The folder name is not valid.');
      next.name = name;
      next.nameLower = name.toLowerCase();
    }
    if (patch.parentId !== undefined && patch.parentId !== folder.parentFolderId) {
      if (patch.parentId === folderId) {
        throw new AppError(409, 'CONFLICT', "A folder can't be moved into itself.");
      }
      if (patch.parentId !== ROOT_FOLDER_ID) {
        const targetChain = await this.lineage(userId, patch.parentId);
        // Cycle prevention: the destination must not be this folder or any of its descendants.
        if (targetChain.some((f) => f.folderId === folderId)) {
          throw new AppError(
            409,
            'CONFLICT',
            "A folder can't be moved into one of its own subfolders.",
          );
        }
        // Depth limit must hold for the deepest folder inside the moved subtree too.
        const height = await this.subtreeHeight(userId, folderId);
        if (targetChain.length + height > MAX_FOLDER_DEPTH) {
          throw new AppError(409, 'CONFLICT', 'Folders cannot be nested this deeply.');
        }
        // Concurrency: the destination and all its ancestors must be unchanged when we write,
        // so two opposite moves (A→B and B→A) can never both succeed and create a cycle.
        guards = targetChain.map((f) => ({ folderId: f.folderId, version: f.version }));
      }
      next.parentFolderId = patch.parentId;
    }
    if ((await this.d.metadata.saveFolder(next, folder.version, guards)) === 'CONFLICT') {
      throw CONFLICT();
    }
    await this.audit(userId, 'FOLDER_UPDATE', folderId);
    return toFolderDto(next);
  }

  // ------------------------------------------------------------------ files

  async updateFile(
    userId: string,
    fileId: string,
    patch: { name?: string; folderId?: string; isStarred?: boolean },
  ): Promise<FileDto> {
    const file = await this.d.files.getAvailable(userId, fileId);
    const next: FileRecord = { ...file, updatedAt: this.iso(), version: file.version + 1 };

    if (patch.name !== undefined) {
      let name = sanitizeFileName(patch.name);
      if (!name) throw new AppError(400, 'VALIDATION_FAILED', 'The file name is not valid.');
      // Keep the original extension so a rename can never change how the file is downloaded/opened.
      const ext = extensionOf(file.originalName);
      if (ext && extensionOf(name) !== ext) name = sanitizeFileName(`${name}.${ext}`) ?? name;
      next.displayName = name;
      next.nameLower = name.toLowerCase();
    }
    const moving = patch.folderId !== undefined && patch.folderId !== file.folderId;
    if (moving) {
      await this.assertDestination(userId, patch.folderId!);
      next.folderId = patch.folderId!;
    }
    if (patch.isStarred !== undefined) next.isStarred = patch.isStarred;

    // When moving, the destination must still be active at write time (not trashed meanwhile).
    const saved = await this.d.metadata.saveFile(
      next,
      file.version,
      undefined,
      moving ? [{ folderId: next.folderId }] : undefined,
    );
    if (saved === 'CONFLICT') {
      if (moving) await this.assertDestination(userId, next.folderId); // 404 if it vanished
      throw CONFLICT();
    }
    await this.audit(userId, 'FILE_UPDATE', fileId);
    return toFileDto(next);
  }

  // ------------------------------------------------------------------ trash

  private trashDelta(file: FileRecord, direction: 1 | -1): ProfileDelta {
    return {
      trashBytes: direction * file.sizeBytes,
      category: { category: file.category, bytes: -direction * file.sizeBytes },
    };
  }

  /** Saves with a bounded re-read/retry on concurrent modification. */
  private async retrying<T extends FileRecord | FolderRecord>(
    load: () => Promise<T | null>,
    apply: (current: T) => Promise<WriteResult> | null,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = await load();
      if (!current) return false;
      const op = apply(current);
      if (!op) return false;
      if ((await op) === 'OK') return true;
    }
    return false;
  }

  async trashFile(userId: string, fileId: string): Promise<void> {
    const file = await this.d.files.getAvailable(userId, fileId);
    const now = this.iso();
    const next: FileRecord = {
      ...file,
      deletedAt: now,
      trashRootId: fileId,
      updatedAt: now,
      version: file.version + 1,
    };
    if (
      (await this.d.metadata.saveFile(next, file.version, this.trashDelta(file, 1))) === 'CONFLICT'
    ) {
      throw CONFLICT();
    }
    await this.audit(userId, 'FILE_TRASH', fileId);
  }

  /**
   * Trashes a folder and everything inside it. The folder is marked first; descendants are then
   * marked with trashRootId = folderId. Re-running on a folder that is already the root of a trash
   * entry resumes an interrupted cascade, so the operation is idempotent.
   */
  async trashFolder(userId: string, folderId: string): Promise<void> {
    const folder = await this.d.metadata.getFolder(userId, folderId);
    if (!folder || (folder.deletedAt && folder.trashRootId !== folderId)) {
      throw AppError.notFound('Folder not found.');
    }
    const now = this.iso();
    if (!folder.deletedAt) {
      const next: FolderRecord = {
        ...folder,
        deletedAt: now,
        trashRootId: folderId,
        updatedAt: now,
        version: folder.version + 1,
      };
      if ((await this.d.metadata.saveFolder(next, folder.version)) === 'CONFLICT') throw CONFLICT();
    }

    const queue = [folderId];
    const attempted = new Set<string>();
    while (queue.length > 0 && attempted.size < MAX_CASCADE_ITEMS) {
      const parent = queue.shift()!;
      // Re-query from the start each time: marked items leave the parent index. Stop when a page
      // has nothing new (an item that could not be updated must not cause an endless loop).
      for (;;) {
        const page = await this.d.metadata.listChildren(userId, parent, {
          includeFiles: true,
          sort: 'name',
          order: 'asc',
          limit: 100,
        });
        const fresh = page.items.filter((i) => !attempted.has(itemId(i)));
        if (fresh.length === 0) break;
        for (const item of fresh) {
          attempted.add(itemId(item));
          if (item.kind === 'folder') {
            const id = item.folder.folderId;
            await this.retrying(
              () => this.d.metadata.getFolder(userId, id),
              (cur) =>
                cur.deletedAt
                  ? null
                  : this.d.metadata.saveFolder(
                      {
                        ...cur,
                        deletedAt: now,
                        trashRootId: folderId,
                        updatedAt: now,
                        version: cur.version + 1,
                      },
                      cur.version,
                    ),
            );
            queue.push(id);
          } else {
            const id = item.file.fileId;
            await this.retrying(
              () => this.d.metadata.getFile(userId, id),
              (cur) =>
                cur.deletedAt || cur.uploadStatus !== 'AVAILABLE'
                  ? null
                  : this.d.metadata.saveFile(
                      {
                        ...cur,
                        deletedAt: now,
                        trashRootId: folderId,
                        updatedAt: now,
                        version: cur.version + 1,
                      },
                      cur.version,
                      this.trashDelta(cur, 1),
                    ),
            );
          }
        }
      }
    }
    await this.audit(userId, 'FOLDER_TRASH', folderId);
  }

  async listTrash(userId: string, limit: number, cursor?: string) {
    const shape = JSON.stringify(['trash', limit]);
    const startKey = decodeCursor(this.d.cursorKey, userId, shape, cursor);
    const page = await this.d.metadata.listTrash(userId, undefined, limit, startKey);
    return {
      items: page.items.map(toTrashDto),
      nextCursor: encodeCursor(this.d.cursorKey, userId, shape, page.lastKey),
    };
  }

  /** Finds a top-level trash entry (file or folder) by id. */
  private async trashEntry(userId: string, id: string): Promise<DriveItem> {
    const file = await this.d.metadata.getFile(userId, id);
    if (file?.deletedAt && file.trashRootId === id) return { kind: 'file', file };
    const folder = await this.d.metadata.getFolder(userId, id);
    if (folder?.deletedAt && folder.trashRootId === id) return { kind: 'folder', folder };
    throw AppError.notFound('Item not found in trash.');
  }

  private async restoreTarget(userId: string, parentId: string): Promise<string> {
    if (parentId === ROOT_FOLDER_ID) return ROOT_FOLDER_ID;
    const parent = await this.d.metadata.getFolder(userId, parentId);
    return parent && !parent.deletedAt ? parentId : ROOT_FOLDER_ID;
  }

  private restoredFile(cur: FileRecord, now: string, folderId = cur.folderId): FileRecord {
    const { deletedAt: _d, trashRootId: _t, ...rest } = cur;
    return { ...rest, folderId, updatedAt: now, version: cur.version + 1 };
  }

  private restoredFolder(
    cur: FolderRecord,
    now: string,
    parentFolderId = cur.parentFolderId,
  ): FolderRecord {
    const { deletedAt: _d, trashRootId: _t, ...rest } = cur;
    return { ...rest, parentFolderId, updatedAt: now, version: cur.version + 1 };
  }

  /**
   * Restores a top-level trash entry to its original folder (or My Drive if that folder is gone).
   * For folders, descendants are restored first and the folder last, so an interrupted restore
   * can simply be repeated.
   */
  async restore(userId: string, id: string) {
    const entry = await this.trashEntry(userId, id);
    const now = this.iso();

    if (entry.kind === 'file') {
      const file = entry.file;
      const target = await this.restoreTarget(userId, file.folderId);
      const ok = await this.retrying(
        () => this.d.metadata.getFile(userId, id),
        (cur) =>
          cur.trashRootId !== id
            ? null
            : this.d.metadata.saveFile(
                this.restoredFile(cur, now, target),
                cur.version,
                this.trashDelta(cur, -1),
              ),
      );
      if (!ok) throw CONFLICT();
      await this.audit(userId, 'FILE_RESTORE', id);
      return { type: 'file' as const, restoredTo: target };
    }

    const folder = entry.folder;
    const attempted = new Set<string>();
    for (;;) {
      const page = await this.d.metadata.listTrash(userId, id, 100);
      const fresh = page.items.filter((i) => !attempted.has(itemId(i)));
      if (fresh.length === 0 || attempted.size >= MAX_CASCADE_ITEMS) break;
      for (const item of fresh) {
        attempted.add(itemId(item));
        if (item.kind === 'file') {
          const fid = item.file.fileId;
          await this.retrying(
            () => this.d.metadata.getFile(userId, fid),
            (cur) =>
              cur.trashRootId !== id
                ? null
                : this.d.metadata.saveFile(
                    this.restoredFile(cur, now),
                    cur.version,
                    this.trashDelta(cur, -1),
                  ),
          );
        } else {
          const did = item.folder.folderId;
          await this.retrying(
            () => this.d.metadata.getFolder(userId, did),
            (cur) =>
              cur.trashRootId !== id
                ? null
                : this.d.metadata.saveFolder(this.restoredFolder(cur, now), cur.version),
          );
        }
      }
    }
    const target = await this.restoreTarget(userId, folder.parentFolderId);
    const ok = await this.retrying(
      () => this.d.metadata.getFolder(userId, id),
      (cur) =>
        cur.trashRootId !== id
          ? null
          : this.d.metadata.saveFolder(this.restoredFolder(cur, now, target), cur.version),
    );
    if (!ok) throw CONFLICT();
    await this.audit(userId, 'FOLDER_RESTORE', id);
    return { type: 'folder' as const, restoredTo: target };
  }

  /**
   * Permanently deletes a top-level trash entry. S3 objects are deleted first, then metadata, so
   * a failure part-way leaves a retryable trash entry rather than an orphaned object.
   *
   * With S3 versioning enabled, DeleteObject only adds a delete marker: earlier versions remain
   * (recoverable by the account owner) and the backend deliberately has no permission to destroy
   * them. `versionsRetained` reports this honestly.
   */
  async deletePermanently(userId: string, id: string) {
    const entry = await this.trashEntry(userId, id);
    let deletedFiles = 0;
    let deletedFolders = 0;
    let versionsRetained = false;

    const deleteFileRecord = async (file: FileRecord) => {
      const thumbKey = thumbnailObjectKey(this.d.config.s3.keyPrefix, userId, file.fileId);
      for (const key of [file.s3Key, thumbKey]) {
        if (!isOwnedKey(this.d.config.s3.keyPrefix, userId, file.fileId, key)) {
          this.d.log?.('permanent_delete_key_mismatch', { fileId: file.fileId });
          throw new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
        }
        await this.d.storage.delete(key);
      }
      if (file.s3VersionId && file.s3VersionId !== 'null') versionsRetained = true;
      const result = await this.d.metadata.deleteFile(file, {
        usedBytes: -file.sizeBytes,
        trashBytes: -file.sizeBytes,
      });
      if (result === 'CONFLICT') throw CONFLICT();
      deletedFiles++;
    };

    if (entry.kind === 'file') {
      await deleteFileRecord(entry.file);
      await this.audit(userId, 'FILE_DELETE_PERMANENT', id);
      return { deletedFiles, deletedFolders, versionsRetained };
    }

    const attempted = new Set<string>();
    for (;;) {
      const page = await this.d.metadata.listTrash(userId, id, 100);
      const pending = page.items.filter((i) => !attempted.has(itemId(i)));
      if (pending.length === 0 || attempted.size >= MAX_CASCADE_ITEMS) break;
      for (const item of pending) {
        attempted.add(itemId(item));
        if (item.kind === 'file') {
          const fresh = await this.d.metadata.getFile(userId, item.file.fileId);
          if (fresh?.trashRootId === id) await deleteFileRecord(fresh);
        } else {
          const fresh = await this.d.metadata.getFolder(userId, item.folder.folderId);
          if (fresh?.trashRootId === id) {
            if ((await this.d.metadata.deleteFolder(fresh)) === 'CONFLICT') throw CONFLICT();
            deletedFolders++;
          }
        }
      }
    }
    if ((await this.d.metadata.deleteFolder(entry.folder)) === 'CONFLICT') throw CONFLICT();
    deletedFolders++;
    await this.audit(userId, 'FOLDER_DELETE_PERMANENT', id);
    return { deletedFiles, deletedFolders, versionsRetained };
  }

  // ------------------------------------------------------------------ views

  private async fileIndexView(
    userId: string,
    view: 'recent' | 'starred',
    limit: number,
    cursor?: string,
  ) {
    const shape = JSON.stringify([view, limit]);
    const startKey = decodeCursor(this.d.cursorKey, userId, shape, cursor);
    const page =
      view === 'recent'
        ? await this.d.metadata.listRecent(userId, limit, startKey)
        : await this.d.metadata.listStarred(userId, limit, startKey);
    return {
      items: page.items.map(toFileDto),
      nextCursor: encodeCursor(this.d.cursorKey, userId, shape, page.lastKey),
    };
  }

  recent(userId: string, limit: number, cursor?: string) {
    return this.fileIndexView(userId, 'recent', limit, cursor);
  }

  starred(userId: string, limit: number, cursor?: string) {
    return this.fileIndexView(userId, 'starred', limit, cursor);
  }

  async search(
    userId: string,
    q: { q: string; category?: FileCategory; limit: number; cursor?: string },
  ) {
    const shape = JSON.stringify(['search', q.q.toLowerCase(), q.category ?? '', q.limit]);
    const startKey = decodeCursor(this.d.cursorKey, userId, shape, q.cursor);
    const page = await this.d.metadata.search(userId, q.q, q.category, q.limit, startKey);
    const items: SearchItemDto[] = page.items
      .filter((i) => i.kind === 'folder' || i.file.uploadStatus === 'AVAILABLE')
      .map((i) =>
        i.kind === 'file'
          ? { type: 'file' as const, ...toFileDto(i.file) }
          : { type: 'folder' as const, ...toFolderDto(i.folder) },
      );
    return { items, nextCursor: encodeCursor(this.d.cursorKey, userId, shape, page.lastKey) };
  }
}
