export const weatherTimezone = "America/Bogota";
export const exampleLocation = { latitude: 0, longitude: 0 };
export const photoTime = Date.parse("2030-01-10T15:00:00-05:00");
export type Location = { latitude: number; longitude: number };
export type WeatherSettings = Location & { bearing: number | null; sunFrom: string; rainAlerts: boolean; sunAlerts: boolean };
export type SolarPosition = { time: number; bearing: number; elevation: number };
type HourValues = {
  time: number;
  temperature_2m: number | null;
  precipitation_probability: number | null;
  cloud_cover: number | null;
  wind_gusts_10m: number | null;
  shortwave_radiation: number | null;
  direct_normal_irradiance: number | null;
  weather_code?: number | null;
  is_day?: number | null;
};
export type ForecastHour = HourValues;
export type Forecast = {
  location: string;
  updatedAt: number;
  hours: ForecastHour[];
  dailyWeatherCodes?: Partial<Record<string, number>>;
};

type WeatherCondition = readonly [emoji: string, label: string];
// WMO codes provided by Open-Meteo for hourly and daily forecasts.
const conditions: Partial<Record<number, WeatherCondition>> = {
  0: ["☀️", "Despejado"],
  1: ["🌤️", "Mayormente despejado"],
  2: ["⛅️", "Parcialmente nublado"],
  3: ["☁️", "Cubierto"],
  45: ["🌫️", "Niebla"],
  48: ["🌫️", "Niebla helada"],
  51: ["💧", "Llovizna ligera"],
  53: ["💧", "Llovizna moderada"],
  55: ["🌧️", "Llovizna intensa"],
  56: ["🌧️", "Llovizna helada ligera"],
  57: ["🌧️", "Llovizna helada intensa"],
  61: ["🌦️", "Lluvia ligera"],
  63: ["🌧️", "Lluvia moderada"],
  65: ["🌧️", "Lluvia intensa"],
  66: ["🌧️", "Lluvia helada ligera"],
  67: ["🌧️", "Lluvia helada intensa"],
  71: ["❄️", "Nevada ligera"],
  73: ["❄️", "Nevada moderada"],
  75: ["🌨️", "Nevada intensa"],
  77: ["❄️", "Granos de nieve"],
  80: ["🌦️", "Chubascos ligeros"],
  81: ["🌧️", "Chubascos moderados"],
  82: ["🌧️", "Chubascos intensos"],
  85: ["🌨️", "Chubascos de nieve ligeros"],
  86: ["🌨️", "Chubascos de nieve intensos"],
  95: ["⛈️", "Tormenta eléctrica"],
  96: ["⛈️", "Tormenta con granizo ligero"],
  97: ["⛈️", "Tormenta fuerte"],
  99: ["⛈️", "Tormenta con granizo intenso"],
};

export function weatherCondition(code?: number | null, isDay?: number | null): WeatherCondition | undefined {
  if (code == null) return undefined;
  if (isDay === 0 && (code === 0 || code === 1)) return ["🌙", code === 0 ? "Noche despejada" : "Noche mayormente despejada"];
  return conditions[code];
}

const prefix = "un-lugar.weather";
const fields = ["temperature_2m", "precipitation_probability", "cloud_cover", "wind_gusts_10m", "shortwave_radiation", "direct_normal_irradiance", "weather_code", "is_day"] as const;
const hourlyTime = new Intl.DateTimeFormat("es-CO", { timeZone: weatherTimezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: weatherTimezone, year: "numeric", month: "2-digit", day: "2-digit" });
const radians = Math.PI / 180;
const solarStep = 5 * 60000;

export const clockTime = (timestamp: number) => hourlyTime.format(timestamp);
export function bogotaDate(timestamp: number) {
  const parts = Object.fromEntries(localDate.formatToParts(timestamp).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join("-");
}

function readLocal<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") as T | null; }
  catch { return null; }
}

function writeLocal(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

const firstAfternoonTime = "12:00";
export function afternoonStart(value?: string | null) {
  return value && /^(?:1[2-9]|2[0-3]):[0-5][0-9]$/.test(value) ? value : firstAfternoonTime;
}

export function loadWeatherSettings(): WeatherSettings {
  const stored = readLocal<WeatherSettings>(prefix + ".settings");
  return { ...exampleLocation, bearing: null, rainAlerts: true, sunAlerts: true, ...stored, sunFrom: afternoonStart(stored?.sunFrom) };
}

export const saveWeatherSettings = (settings: WeatherSettings) => writeLocal(prefix + ".settings", settings);
const forecastLocation = ({ latitude, longitude }: Location) => latitude + "," + longitude;

export function loadForecast(location: Location) {
  const cached = readLocal<Forecast>(prefix + ".forecast");
  return cached?.location === forecastLocation(location) ? cached : null;
}

export async function requestForecast(location: Location, signal: AbortSignal): Promise<Forecast> {
  const params = new URLSearchParams({
    latitude: String(location.latitude), longitude: String(location.longitude),
    hourly: fields.join(","), daily: "weather_code", timezone: weatherTimezone, timeformat: "unixtime", forecast_days: String(laundryDays + 1),
  });
  const response = await fetch("/api/forecast-disabled?" + params, { signal });
  if (!response.ok) throw new Error("Open-Meteo no respondió");
  const { hourly, daily } = await response.json() as {
    hourly?: Record<keyof HourValues, (number | null)[]>;
    daily?: { time?: number[]; weather_code?: (number | null)[] };
  };
  if (!Array.isArray(hourly?.time) || hourly.time.length === 0) throw new Error("Pronóstico vacío");
  const hours = hourly.time.flatMap((time, index) => {
    if (typeof time !== "number" || !Number.isFinite(time)) return [];
    const values = Object.fromEntries(fields.map((field) => [field, hourly[field]?.[index] ?? null])) as Omit<HourValues, "time">;
    return [{ time: time * 1000, ...values }];
  });
  const dailyWeatherCodes: Forecast["dailyWeatherCodes"] = {};
  for (const [index, time] of (daily?.time ?? []).entries()) {
    const code = daily?.weather_code?.[index];
    if (Number.isFinite(time) && typeof code === "number") dailyWeatherCodes[bogotaDate(time * 1000)] = code;
  }
  const forecast = { location: forecastLocation(location), updatedAt: Date.now(), hours, dailyWeatherCodes };
  if (signal.aborted) throw signal.reason;
  writeLocal(prefix + ".forecast", forecast);
  return forecast;
}

export function solarPosition(time: number, { latitude, longitude }: Location): SolarPosition {
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const jan1 = Date.UTC(year, 0, 1);
  const daysInYear = (Date.UTC(year + 1, 0, 1) - jan1) / 86400000;
  const utcHour = (time % 86400000 + 86400000) % 86400000 / 3600000;
  // NOAA fractional-year approximation. Azimuth is clockwise from true north.
  const gamma = 2 * Math.PI * ((time - jan1) / 86400000 - .5) / daysInYear;
  const sin = Math.sin(gamma);
  const cos = Math.cos(gamma);
  const sin2 = Math.sin(2 * gamma);
  const cos2 = Math.cos(2 * gamma);
  const equation = 229.18 * (.000075 + .001868 * cos - .032077 * sin - .014615 * cos2 - .040849 * sin2);
  const declination = .006918 - .399912 * cos + .070257 * sin - .006758 * cos2 + .000907 * sin2
    - .002697 * Math.cos(3 * gamma) + .00148 * Math.sin(3 * gamma);
  const hourAngle = (utcHour * 15 + equation / 4 + longitude - 180) * radians;
  const lat = latitude * radians;
  const z = Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle);
  const elevation = Math.asin(Math.max(-1, Math.min(1, z))) / radians;
  const bearing = (Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(lat)
    - Math.tan(declination) * Math.cos(lat)) / radians + 540) % 360;
  return { time, bearing, elevation };
}

export function solarDay(day: string, location: Location) {
  const start = Date.parse(day + "T00:00:00-05:00");
  return Array.from({ length: 288 }, (_, index) => solarPosition(start + index * solarStep, location));
}

export function windowIntervals(path: SolarPosition[], bearing: number | null, earliest = -Infinity) {
  if (bearing === null) return [];
  const intervals: [number, number][] = [];
  let start: number | null = null;
  for (const sun of path) {
    const relativeBearing = (sun.bearing - bearing + 540) % 360 - 180;
    if (sun.elevation > 0 && Math.abs(relativeBearing) < 90) {
      start ??= sun.time;
    } else if (start !== null) {
      if (sun.time > earliest) intervals.push([Math.max(start, earliest), sun.time]);
      start = null;
    }
  }
  if (start !== null) {
    const end = path[path.length - 1].time + solarStep;
    if (end > earliest) intervals.push([Math.max(start, earliest), end]);
  }
  return intervals;
}

export function afternoonSun(day: string, settings: WeatherSettings, path = solarDay(day, settings)) {
  const earliest = Date.parse(day + "T" + afternoonStart(settings.sunFrom) + ":00-05:00");
  return windowIntervals(path, settings.bearing, earliest);
}

export const laundryDays = 7;
export const laundryRainLimit = 30;
const minDirectRadiation = 120;
const minimumLaundryMinutes = 30;
const hourMs = 3600000;
type TimeRange = [start: number, end: number];
type LaundryWindow = { start: number; end: number; maxRain: number };

export function laundryOutlook(now: number, settings: WeatherSettings, hours: ForecastHour[]) {
  const firstDay = Date.parse(bogotaDate(now) + "T00:00:00-05:00");
  const hourlyForecast = new Map(hours.map((hour) => [hour.time, hour]));
  const nextFiveMinutes = Math.ceil(now / solarStep) * solarStep;
  return Array.from({ length: laundryDays }, (_, index) => {
    const day = firstDay + index * 86400000;
    const temperatures: number[] = [];
    const rainProbabilities: number[] = [];
    for (let hour = 0; hour < 24; hour++) {
      const temperature = hourlyForecast.get(day + hour * hourMs)?.temperature_2m;
      if (typeof temperature === "number") temperatures.push(temperature);
      const rain = hourlyForecast.get(day + (hour + 1) * hourMs)?.precipitation_probability;
      if (typeof rain === "number") rainProbabilities.push(rain);
    }
    const minimum = temperatures.length ? Math.min(...temperatures) : null;
    const maximum = temperatures.length ? Math.max(...temperatures) : null;
    const maxDailyRain = rainProbabilities.length ? Math.max(...rainProbabilities) : null;
    const allSun = afternoonSun(bogotaDate(day), settings);
    const possible = allSun.map(([start, end]): TimeRange => [Math.max(start, nextFiveMinutes), end])
      .filter(([start, end]) => end > start);
    const favorable: LaundryWindow[] = [];
    let missingForecast = false;
    for (const [start, end] of possible) {
      for (let cursor = start; cursor < end;) {
        // Probability and radiation are for the hour ending at the timestamp.
        const hourEnd = (Math.floor(cursor / hourMs) + 1) * hourMs;
        const stop = Math.min(end, hourEnd);
        const forecast = hourlyForecast.get(hourEnd);
        const rain = forecast?.precipitation_probability;
        const radiation = forecast?.direct_normal_irradiance;
        if (typeof rain !== "number" || typeof radiation !== "number") {
          missingForecast = true;
        } else if (rain <= laundryRainLimit && radiation >= minDirectRadiation) {
          const previous = favorable.at(-1);
          if (previous?.end === cursor) {
            previous.end = stop;
            previous.maxRain = Math.max(previous.maxRain, rain);
          } else {
            favorable.push({ start: cursor, end: stop, maxRain: rain });
          }
        }
        cursor = stop;
      }
    }
    const best = favorable
      .filter(({ start, end }) => end - start >= minimumLaundryMinutes * 60000)
      .sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.maxRain - b.maxRain)[0];
    return { day, minimum, maximum, maxDailyRain, possible, best, missingForecast, passed: allSun.length > 0 && possible.length === 0 };
  });
}
