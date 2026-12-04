import { afterEach, describe, expect, it, vi } from 'vitest'
import { allowedChats, chatTargets, inChat, userAllowed } from './api'

afterEach(() => vi.unstubAllEnvs())

describe('where questions go', () => {
  it('reads a plain chat id', () => {
    vi.stubEnv('TELEGRAM_ALLOWED_CHAT_IDS', '486303922')
    expect(chatTargets()).toEqual([{ chat: '486303922' }])
  })

  it('reads a forum topic after a slash', () => {
    vi.stubEnv('TELEGRAM_ALLOWED_CHAT_IDS', '-1006014851877/4, 486303922')
    expect(chatTargets()).toEqual([{ chat: '-1006014851877', thread: 4 }, { chat: '486303922' }])
    expect(allowedChats()).toEqual(new Set(['-1006014851877', '486303922']))
  })

  it('drops a topic that is not a positive whole number rather than guessing', () => {
    vi.stubEnv('TELEGRAM_ALLOWED_CHAT_IDS', '-100123/abc,-100456/0,-100789/')
    expect(chatTargets()).toEqual([{ chat: '-100123' }, { chat: '-100456' }, { chat: '-100789' }])
  })

  it('posts into the configured topic and nowhere else', () => {
    vi.stubEnv('TELEGRAM_ALLOWED_CHAT_IDS', '-1006014851877/4,486303922')
    expect(inChat('-1006014851877')).toEqual({ chat_id: '-1006014851877', message_thread_id: 4 })
    expect(inChat('486303922')).toEqual({ chat_id: '486303922' })
  })

  it('treats an empty list as no chats at all', () => {
    vi.stubEnv('TELEGRAM_ALLOWED_CHAT_IDS', '')
    expect(chatTargets()).toEqual([])
  })
})

describe('who may press a button', () => {
  it('lets anyone in an allowed chat through when no user list is set', () => {
    vi.stubEnv('TELEGRAM_ALLOWED_USER_IDS', '')
    expect(userAllowed(123)).toBe(true)
    expect(userAllowed(undefined)).toBe(true)
  })

  it('lets only listed users through once a list is set', () => {
    vi.stubEnv('TELEGRAM_ALLOWED_USER_IDS', '486303922, 42')
    expect(userAllowed(486303922)).toBe(true)
    expect(userAllowed('42')).toBe(true)
    expect(userAllowed(43)).toBe(false)
  })

  it('refuses an update with no sender once a list is set', () => {
    vi.stubEnv('TELEGRAM_ALLOWED_USER_IDS', '486303922')
    expect(userAllowed(undefined)).toBe(false)
  })
})
