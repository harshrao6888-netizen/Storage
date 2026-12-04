import { useMatch } from 'react-router'
import { ROOT_FOLDER_ID } from '@/types/api'

/** Folder open in the drive browser, or 'ROOT' anywhere else (uploads/new folder target). */
export function useCurrentFolderId(): string {
  const match = useMatch('/drive/folders/:folderId')
  return match?.params.folderId || ROOT_FOLDER_ID
}
