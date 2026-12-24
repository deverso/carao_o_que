import { describe, expect, it } from 'vitest'
import { autoGainDb, AUTO_MAX_DB, AUTO_MIN_DB, micConstraints } from './engine'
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
      autoLevel: false,
    }
    saveSettings(settings, storage)
    expect(loadSettings(storage)).toEqual(settings)
  })

  it('ignora valores inválidos ou JSON quebrado', () => {
    const bad = {
      enabled: 'sim',
      preset: 'xyz',
      autoLevel: 'x',
      compressor: 1,
    }
    expect(loadSettings(memoryStorage({ [SETTINGS_KEY]: JSON.stringify(bad) }))).toEqual(
      DEFAULT_SETTINGS,
    )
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

describe('nível automático do microfone', () => {
  it('leva a voz medida até o alvo, dentro dos limites', () => {
    expect(autoGainDb(-30, -19)).toBe(11)
    expect(autoGainDb(-10, -19)).toBe(-9)
    expect(autoGainDb(-60, -19)).toBe(AUTO_MAX_DB)
    expect(autoGainDb(0, -19)).toBe(AUTO_MIN_DB)
  })
})

describe('afinação suave nas configurações', () => {
  it('vem ligada a 40% e limita a intensidade', () => {
    localStorage.clear()
    expect(loadSettings()).toMatchObject({ tune: true, tuneStrength: 0.4 })
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ tune: false, tuneStrength: 5 }))
    expect(loadSettings()).toMatchObject({ tune: false, tuneStrength: 0.8 })
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ tuneStrength: 'muito' }))
    expect(loadSettings().tuneStrength).toBe(0.4)
  })
})

describe('entradas do modo nativo', () => {
  it('guarda Mic 1 e Mic 2 e limita o ganho', () => {
    const storage = new Map<string, string>()
    const fake = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
    } as unknown as Storage
    fake.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        nativeInputs: [
          { on: false, gainDb: 40 },
          { on: 'sim', gainDb: -3 },
        ],
      }),
    )
    expect(loadSettings(fake).nativeInputs).toEqual([
      { on: false, gainDb: 12 },
      { on: true, gainDb: -3 },
    ])
  })

  it('usa as duas entradas ligadas por padrão', () => {
    const empty = { getItem: () => null } as unknown as Storage
    expect(loadSettings(empty).nativeInputs).toEqual(DEFAULT_SETTINGS.nativeInputs)
  })
})
