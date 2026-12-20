import {
  lightInputValue,
  parseLightInput,
  parseTemperatureInput,
  temperatureInputValue,
  type UnitPreferences,
} from '@/lib/units'

export const text = (fd: FormData, key: string) => String(fd.get(key) || '').trim() || null
export const number = (fd: FormData, key: string, min: number, max: number) => {
  const value = text(fd, key)
  if (value == null) return null
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) throw new Error(`${key} must be between ${min} and ${max}.`)
  return parsed
}
export const integer = (fd: FormData, key: string, min: number, max: number) => {
  const value = number(fd, key, min, max)
  return value == null ? null : Math.round(value)
}
export const optionalBoolean = (fd: FormData, key: string) => {
  const value = text(fd, key)
  if (value == null) return null
  if (value === 'true') return true
  if (value === 'false') return false
  throw new Error(`Invalid ${key} value.`)
}

export const allowed = (value: string | null, values: string[]) => value && values.includes(value) ? value : null

export function preferredTemperature(fd: FormData, key: string, preferences: UnitPreferences, existing?: number | null) {
  const value = text(fd, key)
  if (value == null) return null
  if (existing != null && value === temperatureInputValue(existing, preferences.temperatureUnit)) return existing
  const canonical = parseTemperatureInput(value, preferences.temperatureUnit)
  if (canonical < -60 || canonical > 80) throw new Error(`${key} is outside the supported temperature range.`)
  return canonical
}

export function preferredLight(fd: FormData, key: string, preferences: UnitPreferences, existing?: number | null) {
  const value = text(fd, key)
  if (value == null) return null
  if (existing != null && value === lightInputValue(existing, preferences.lightUnit)) return existing
  const canonical = Math.round(parseLightInput(value, preferences.lightUnit))
  if (canonical < 0 || canonical > 500000) throw new Error(`${key} is outside the supported measured-light range.`)
  return canonical
}

export function husbandryEnvironmentData(fd: FormData, preferences: UnitPreferences, existing?: Record<string, any> | null) {
  const temperatureMinC = preferredTemperature(fd, 'environmentTemperatureMinC', preferences, existing?.environmentTemperatureMinC)
  const temperatureMaxC = preferredTemperature(fd, 'environmentTemperatureMaxC', preferences, existing?.environmentTemperatureMaxC)
  const nighttimeTemperatureMinC = preferredTemperature(fd, 'environmentNightTemperatureMinC', preferences, existing?.environmentNightTemperatureMinC)
  const nighttimeTemperatureMaxC = preferredTemperature(fd, 'environmentNightTemperatureMaxC', preferences, existing?.environmentNightTemperatureMaxC)
  const humidityMinPercent = number(fd, 'environmentHumidityMinPercent', 0, 100)
  const humidityMaxPercent = number(fd, 'environmentHumidityMaxPercent', 0, 100)
  const lightMinLux = preferredLight(fd, 'environmentLightMinLux', preferences, existing?.environmentLightMinLux)
  const lightMaxLux = preferredLight(fd, 'environmentLightMaxLux', preferences, existing?.environmentLightMaxLux)
  const photoperiodMinHours = number(fd, 'environmentPhotoperiodMinHours', 0, 24)
  const photoperiodMaxHours = number(fd, 'environmentPhotoperiodMaxHours', 0, 24)
  if (temperatureMinC != null && temperatureMaxC != null && temperatureMinC > temperatureMaxC) throw new Error('Minimum temperature cannot exceed maximum temperature.')
  if (nighttimeTemperatureMinC != null && nighttimeTemperatureMaxC != null && nighttimeTemperatureMinC > nighttimeTemperatureMaxC) throw new Error('Minimum nighttime temperature cannot exceed maximum nighttime temperature.')
  if (humidityMinPercent != null && humidityMaxPercent != null && humidityMinPercent > humidityMaxPercent) throw new Error('Minimum humidity cannot exceed maximum humidity.')
  if (lightMinLux != null && lightMaxLux != null && lightMinLux > lightMaxLux) throw new Error('Minimum measured light cannot exceed maximum measured light.')
  if (photoperiodMinHours != null && photoperiodMaxHours != null && photoperiodMinHours > photoperiodMaxHours) throw new Error('Minimum photoperiod cannot exceed maximum photoperiod.')
  return {
    environmentTemperatureMinC: temperatureMinC,
    environmentTemperatureMaxC: temperatureMaxC,
    environmentNightTemperatureMinC: nighttimeTemperatureMinC,
    environmentNightTemperatureMaxC: nighttimeTemperatureMaxC,
    environmentHumidityMinPercent: humidityMinPercent,
    environmentHumidityMaxPercent: humidityMaxPercent,
    environmentLightLevel: allowed(text(fd, 'environmentLightLevel'), ['VERY_LOW', 'LOW', 'MODERATE', 'BRIGHT', 'VERY_BRIGHT']),
    environmentLightExposure: allowed(text(fd, 'environmentLightExposure'), ['INDIRECT', 'FILTERED', 'MORNING_DIRECT', 'AFTERNOON_DIRECT', 'FULL_DIRECT', 'ARTIFICIAL_ONLY', 'MIXED', 'UNKNOWN']),
    environmentLightMinLux: lightMinLux,
    environmentLightMaxLux: lightMaxLux,
    environmentPhotoperiodMinHours: photoperiodMinHours,
    environmentPhotoperiodMaxHours: photoperiodMaxHours,
    environmentAirflowLevel: allowed(text(fd, 'environmentAirflowLevel'), ['STILL', 'LOW', 'MODERATE', 'HIGH', 'DRAFTY', 'UNKNOWN']),
    environmentStability: allowed(text(fd, 'environmentStability'), ['STABLE', 'MODERATELY_VARIABLE', 'HIGHLY_VARIABLE', 'SEASONAL', 'UNKNOWN']),
    environmentAvoidDrafts: optionalBoolean(fd, 'environmentAvoidDrafts'),
    environmentSeasonalNotes: text(fd, 'environmentSeasonalNotes'),
  }
}
