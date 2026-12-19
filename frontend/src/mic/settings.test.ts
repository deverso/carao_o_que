import { describe, expect, it } from 'vitest'
import { micConstraints } from './engine'
import {
  DEFAULT_SETTINGS,
  loadSettings,
  presetById,
  PRESETS,
  saveSettings,
  SETTINGS_KEY,
} from './settings'

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map(Object.entries(initial))
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, v),
  }
}

describe('configurações do microfone', () => {
  it('começa com o microfone desligado e o preset Leve', () => {
    expect(loadSettings(memoryStorage())).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS.enabled).toBe(false)
  })

  it('guarda e lê de volta', () => {
    const storage = memoryStorage()
    const settings = {
      ...DEFAULT_SETTINGS,
      enabled: true,
      deviceId: 'usb',
      preset: 'stage' as const,
      micVolume: 1.2,
    }
    saveSettings(settings, storage)
    expect(loadSettings(storage)).toEqual(settings)
  })

  it('ignora valores inválidos ou JSON quebrado', () => {
    const bad = {
      enabled: 'sim',
      preset: 'xyz',
      micVolume: 9,
      instrumentalVolume: -1,
      compressor: 1,
    }
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify(bad) }))).toEqual({
      ...DEFAULT_SETTINGS,
      micVolume: 1.5,
      instrumentalVolume: 0,
    })
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: '{oops' }))).toEqual(DEFAULT_SETTINGS)
  })

  it('o preset Desligado não tem reverb nem eco', () => {
    const off = presetById('off')
    expect(off.reverb).toBe(0)
    expect(off.echo).toBe(0)
    expect(PRESETS.map((p) => p.label)).toEqual(['Desligado', 'Leve', 'Estúdio', 'Show'])
  })

  it('pede o microfone sem processamento do navegador (menos latência)', () => {
    const audio = micConstraints('usb').audio as MediaTrackConstraints
    expect(audio).toMatchObject({
      deviceId: { exact: 'usb' },
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    })
    expect((micConstraints('').audio as MediaTrackConstraints).deviceId).toBeUndefined()
  })
})
