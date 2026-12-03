import { describe, expect, it } from 'vitest'
import { sanitizeReturnTo } from '@/utils/returnTo'

describe('sanitizeReturnTo', () => {
  it.each(['/', '/photos', '/drive?folder=abc', '/settings#theme', '/a/b/c'])(
    'accepts same-origin path %s',
    (value) => {
      expect(sanitizeReturnTo(value)).toBe(value)
    },
  )

  it.each([
    null,
    undefined,
    '',
    'photos',
    '//evil.com',
    '///evil.com',
    'https://evil.com',
    'http:/evil.com',
    '/\\evil.com',
    '\\\\evil.com',
    'javascript:alert(1)',
    '/\tevil',
    ' /photos',
    '/login',
    '/signed-out',
    '/' + 'a'.repeat(5000),
  ])('rejects %s', (value) => {
    expect(sanitizeReturnTo(value)).toBe('/')
  })
})
