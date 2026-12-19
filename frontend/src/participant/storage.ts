// Lembra no aparelho quem já entrou, para não pedir nome e foto de novo.
const STORAGE_KEY = 'karaoke.participant.v1'

export interface StoredParticipant {
  id: string
  name: string
}

export function loadStoredParticipant(storage: Storage = localStorage): StoredParticipant | null {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredParticipant>
    if (typeof parsed.id !== 'string' || typeof parsed.name !== 'string') return null
    return { id: parsed.id, name: parsed.name }
  } catch {
    return null
  }
}

export function saveStoredParticipant(
  participant: StoredParticipant,
  storage: Storage = localStorage,
): void {
  storage.setItem(STORAGE_KEY, JSON.stringify({ id: participant.id, name: participant.name }))
}

export function clearStoredParticipant(storage: Storage = localStorage): void {
  storage.removeItem(STORAGE_KEY)
}
