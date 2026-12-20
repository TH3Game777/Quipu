import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  afternoonStart, afternoonSun, exampleLocation, bogotaDate, clockTime, laundryOutlook, laundryRainLimit, loadForecast, loadWeatherSettings, photoTime, requestForecast,
  saveWeatherSettings, solarDay, solarPosition, weatherCondition,
  type Forecast, type SolarPosition, type WeatherSettings,
} from "./weather";
import "./weather.css";

const directions = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
const center = 120;
const rim = 93;
const dateLabel = new Intl.DateTimeFormat("es-CO", { month: "short", day: "numeric", timeZone: "America/Bogota" });
const weekdayLabel = new Intl.DateTimeFormat("es-CO", { weekday: "short", day: "numeric", month: "short", timeZone: "America/Bogota" });
const formatRange = (start: number, end: number) => clockTime(start) + "–" + clockTime(end);
const photoLocation = solarPosition(photoTime, exampleLocation);
const photoDate = bogotaDate(photoTime);
const quantity = (value: number | null, unit: string) => value === null ? "—" : Math.round(value) + " " + unit;

function WeatherConditionIcon({ code, isDay }: { code?: number | null; isDay?: number | null }) {
  const condition = weatherCondition(code, isDay);
  if (!condition) return null;
  const [emoji, label] = condition;
  return <span className="weather-condition" role="img" aria-label={label} title={label}>{emoji}</span>;
}

function compassPoint(bearing: number, radius: number) {
  const angle = bearing * Math.PI / 180;
  return [center + radius * Math.sin(angle), center - radius * Math.cos(angle)] as const;
}

function SolarCompass({ path, selected, bearing }: { path: SolarPosition[]; selected: SolarPosition; bearing: number | null }) {
  const project = (sun: SolarPosition) => compassPoint(sun.bearing, rim * (1 - sun.elevation / 90));
  const [selectedX, selectedY] = project(selected);
  return <svg className="solar-compass" viewBox="0 0 240 240" role="img" aria-label="Trayectoria solar por rumbo y altura">
    {bearing !== null && <path className="solar-window-sector"
      d={"M120 120 L" + compassPoint(bearing - 90, rim).join(" ") + " A93 93 0 0 1 " + compassPoint(bearing + 90, rim).join(" ") + " Z"} />}
    {[rim / 3, rim * 2 / 3, rim].map((radius) => <circle key={radius} className="solar-gridline" cx={center} cy={center} r={radius} />)}
    {["N", "E", "S", "O"].map((direction, index) => {
      const [x, y] = compassPoint(index * 90, 107);
      return <text key={direction} x={x} y={y} textAnchor="middle" dominantBaseline="central">{direction}</text>;
    })}
    <polyline className="solar-path" points={path.filter((sun) => sun.elevation >= 0).map((sun) => project(sun).join(",")).join(" ")} />
    {selected.elevation >= 0 && <circle className="solar-marker" cx={selectedX} cy={selectedY} r="4.5" />}
  </svg>;
}

export function WeatherPage() {
  const [settings, setSettings] = useState(loadWeatherSettings);
  const { latitude, longitude, bearing, sunFrom, rainAlerts, sunAlerts } = settings;
  const [forecast, setForecast] = useState<Forecast | null>(() => loadForecast(settings));
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [refresh, setRefresh] = useState(0);
  const [now, setNow] = useState(Date.now);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [message, setMessage] = useState("");
  const windowSettings = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    let clockTimer: number | undefined;
    const advanceClock = () => {
      const timestamp = Date.now();
      setNow(timestamp);
      window.clearTimeout(clockTimer);
      clockTimer = window.setTimeout(advanceClock, 60000 - timestamp % 60000);
    };
    const retry = () => setRefresh((value) => value + 1);
    advanceClock();
    const forecastTimer = window.setInterval(retry, 20 * 60000);
    window.addEventListener("online", retry);
    window.addEventListener("focus", advanceClock);
    return () => {
      window.clearTimeout(clockTimer);
      window.clearInterval(forecastTimer);
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", advanceClock);
    };
  }, []);

  useEffect(() => {
    const location = { latitude, longitude };
    const controller = new AbortController();
    let active = true;
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    setForecast(loadForecast(location));
    setStatus("loading");
    void requestForecast(location, controller.signal)
      .then((fresh) => {
        if (!active) return;
        setForecast(fresh);
        setStatus("ready");
      })
      .catch(() => { if (active) setStatus("failed"); })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [latitude, longitude, refresh]);

  const today = bogotaDate(now);
  const solarDate = date || today;
  const path = useMemo(() => solarDay(solarDate, { latitude, longitude }), [solarDate, latitude, longitude]);
  const intervals = afternoonSun(solarDate, settings, path);
  const selectedTime = Date.parse(solarDate + "T" + time + ":00-05:00");
  const sun = Number.isFinite(selectedTime) ? solarPosition(selectedTime, { latitude, longitude })
    : solarDate === today ? solarPosition(now, { latitude, longitude })
      : solarDate === photoDate ? solarPosition(photoTime, { latitude, longitude })
        : path.reduce((highest, point) => point.elevation > highest.elevation ? point : highest);
  const forecastHours = forecast?.location === latitude + "," + longitude ? forecast.hours : null;
  const currentHour = Math.floor(now / 3600000) * 3600000;
  const hours = forecastHours?.filter((hour) => hour.time >= currentHour).slice(0, 24) ?? [];
  const outlook = useMemo(() => laundryOutlook(now, settings, forecastHours ?? []), [now, settings, forecastHours]);
  const rain = rainAlerts ? hours.find((hour) => hour.time > now && (hour.precipitation_probability ?? 0) >= 60 && hour.time <= now + 3 * 3600000) : undefined;
  const todaysIntervals = solarDate === today ? intervals : afternoonSun(today, settings);
  const sunAlert = sunAlerts ? todaysIntervals.find(([start, end]) => end > now && start <= now + 3600000) : undefined;
  const unitDirection = directions[Math.round(sun.bearing / 22.5) % directions.length];
  const usingExample = latitude === exampleLocation.latitude && longitude === exampleLocation.longitude;

  const store = (next: WeatherSettings) => {
    setSettings(next);
    return saveWeatherSettings(next);
  };

  const saveLocation = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const bearingValue = String(data.get("bearing"));
    const stored = store({
      ...settings, latitude: Number(data.get("latitude")), longitude: Number(data.get("longitude")),
      bearing: bearingValue === "" ? null : Number(bearingValue) % 360,
      sunFrom: afternoonStart(String(data.get("sunFrom") ?? "")),
    });
    setMessage(stored ? "Configuración guardada en este dispositivo." : "Configuración aplicada durante esta sesión.");
  };

  return <section className="weather-page" aria-label="Tiempo">
    <div className="weather-layout">
      <section className="weather-panel weather-forecast" aria-labelledby="weather-forecast-title">
        <div className="weather-panel-head">
          <h2 id="weather-forecast-title">Pronóstico de 24 horas</h2>
          <button type="button" className="secondary" disabled={status === "loading"} onClick={() => setRefresh((value) => value + 1)}>Actualizar</button>
        </div>
        <p className="weather-caption" role="status">
          {status === "loading" ? "Actualizando pronóstico…"
            : hours.length && forecast ? (status === "failed" ? "Sin conexión. Datos guardados el " : "Actualizado el ")
              + dateLabel.format(forecast.updatedAt) + " a las " + clockTime(forecast.updatedAt)
              : "Pronóstico no disponible. Puedes volver a actualizar."}
        </p>
        {hours.length > 0 && <div className="weather-hours" tabIndex={0} aria-label="Pronóstico por hora">
          {hours.map((hour) => <article key={hour.time} className="weather-hour">
            <div className="weather-card-top">
              <time dateTime={new Date(hour.time).toISOString()} aria-label={dateLabel.format(hour.time) + ", " + clockTime(hour.time)}>{clockTime(hour.time)}</time>
              <WeatherConditionIcon code={hour.weather_code} isDay={hour.is_day} />
            </div>
            <strong>{quantity(hour.temperature_2m, "°C")}</strong>
            <span>Prob. de lluvia {quantity(hour.precipitation_probability, "%")}</span>
            {hour.precipitation_probability !== null && <meter max={100} value={hour.precipitation_probability} aria-label="Probabilidad de precipitación" />}
            <span>Nubes {quantity(hour.cloud_cover, "%")}</span>
            <span>Ráfagas {quantity(hour.wind_gusts_10m, "km/h")}</span>
            <span>Radiación {quantity(hour.shortwave_radiation, "W/m²")}</span>
          </article>)}
        </div>}
        <p className="weather-caption"><a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a> · {usingExample ? "Coordenadas ficticias" : "Ubicación guardada"} · Hora de Colombia</p>
      </section>
      <section className="weather-panel weather-weekly" aria-labelledby="weather-weekly-title">
        <div className="weather-panel-head">
          <h2 id="weather-weekly-title">Pronóstico de 7 días</h2>
          <button type="button" className="secondary" onClick={() => {
            if (windowSettings.current) windowSettings.current.open = true;
            windowSettings.current?.querySelector<HTMLInputElement>(bearing === null ? '[name="bearing"]' : '[name="sunFrom"]')?.focus();
          }}>{bearing === null ? "Configurar ventana" : "Ajustar ventana"}</button>
        </div>
        {bearing === null && <p className="weather-caption">Guarda el rumbo de la ventana para recibir recomendaciones de cuándo tender.</p>}
        <div className="weather-hours weather-week-cards" tabIndex={0} aria-label="Pronóstico semanal por día">
          {outlook.map(({ day, minimum, maximum, maxDailyRain, best, missingForecast, passed }, index) => (
            <article key={day} className="weather-hour">
              <div className="weather-card-top">
                <time dateTime={bogotaDate(day)}>{index === 0 ? "Hoy" : weekdayLabel.format(day)}{index === 0 && <small> · {dateLabel.format(day)}</small>}</time>
                <WeatherConditionIcon code={forecast?.dailyWeatherCodes?.[bogotaDate(day)]} />
              </div>
              <strong>{minimum === null || maximum === null ? "—" : Math.round(minimum) + "–" + Math.round(maximum) + " °C"}</strong>
              <span>Lluvia máx. por hora {quantity(maxDailyRain, "%")}</span>
              {maxDailyRain !== null && <meter max={100} value={maxDailyRain} aria-label="Probabilidad máxima de lluvia por hora del día" />}
              {bearing !== null && <div className="weather-week-sun">
                <span>Mejor franja para tender</span>
                {best ? <>
                  <b className="weather-time-range weather-sun-text">{formatRange(best.start, best.end)}</b>
                  <span>Hasta {Math.round(best.maxRain)} % de lluvia por hora</span>
                </> : <b>{passed ? "Sin horario pendiente" : missingForecast ? "Pronóstico incompleto" : "Sin franja favorable"}</b>}
              </div>}
            </article>
          ))}
        </div>
        {bearing !== null && <p className="weather-caption">
          La mejor franja combina sol directo previsto con hasta {laundryRainLimit} % de probabilidad de lluvia por hora.
        </p>}
      </section>
      <details className="weather-panel weather-solar">
        <summary>Trayectoria del sol</summary>
        <div className="weather-panel-head">
          {(date || time) && <button type="button" className="secondary" onClick={() => { setDate(""); setTime(""); }}>Ahora</button>}
        </div>
        <div className="weather-fields">
          <label>Fecha<input type="date" min="1901-01-01" max="2099-12-31" value={solarDate}
            onChange={(event) => { if (event.currentTarget.validity.valid) setDate(event.currentTarget.value); }} /></label>
          <label>Hora (opcional)<input type="time" value={time} onChange={(event) => setTime(event.currentTarget.value)} /></label>
        </div>
        <SolarCompass path={path} selected={sun} bearing={bearing} />
        <p>{clockTime(sun.time)} · {Math.round(sun.bearing) % 360}° {unitDirection} · {Math.round(sun.elevation)}° de altura</p>
        <p className="weather-sun-text">
          {bearing === null ? "Añade el rumbo para estimar la franja de sol por la tarde."
            : intervals.length ? "Posible sol directo por la tarde · " + intervals.map(([start, end]) => clockTime(start) + "–" + clockTime(end)).join(" · ")
              : "Sin incidencia directa estimada para esta fecha."}
        </p>
        <p className="weather-caption">El marco, los edificios y las nubes pueden recortar la franja estimada.</p>
        <p className="weather-caption">Simulación solar · {Math.round(photoLocation.bearing)}° de rumbo y {Math.round(photoLocation.elevation)}° de altura.</p>
      </details>
      <section className="weather-panel weather-notices" aria-labelledby="weather-alerts-title">
        <h2 id="weather-alerts-title">Avisos</h2>
        <div className="weather-toggles">
          <label><input type="checkbox" checked={rainAlerts} onChange={(event) => store({ ...settings, rainAlerts: event.currentTarget.checked })} /> Lluvia probable</label>
          <label><input type="checkbox" checked={sunAlerts} onChange={(event) => store({ ...settings, sunAlerts: event.currentTarget.checked })} /> Sol directo</label>
        </div>
        <ul aria-live="polite">
          {rain && <li>Lluvia probable · {quantity(rain.precipitation_probability, "%")} para la hora que termina a las {clockTime(rain.time)}.</li>}
          {sunAlert && <li>Posible sol directo {sunAlert[0] > now ? "desde las " + clockTime(sunAlert[0]) : "hasta las " + clockTime(sunAlert[1])}.</li>}
          {sunAlerts && bearing === null && <li>Agrega el rumbo de la ventana para activar el aviso solar.</li>}
          {rainAlerts && hours.length === 0 && status !== "loading" && <li>Aviso de lluvia pendiente por falta de pronóstico.</li>}
        </ul>
        <p className="weather-caption"><a href="https://www.ideam.gov.co/pronosticos-y-alertas" target="_blank" rel="noreferrer">Alertas oficiales del IDEAM</a></p>
      </section>
    </div>
    <details ref={windowSettings} className="weather-panel weather-settings">
      <summary>Ubicación y ventana</summary>
      <form className="weather-fields" onSubmit={saveLocation}>
        <label>Latitud<input name="latitude" type="number" min="-90" max="90" step="any" required defaultValue={latitude} /></label>
        <label>Longitud<input name="longitude" type="number" min="-180" max="180" step="any" required defaultValue={longitude} /></label>
        <label>Rumbo exterior (°)<input name="bearing" type="number" min="0" max="360" step="any" defaultValue={bearing ?? ""} placeholder="Pendiente" /></label>
        <label>El sol llega desde<input name="sunFrom" type="time" min="12:00" defaultValue={sunFrom} /></label>
        <button type="submit" className="secondary">Guardar</button>
      </form>
      <p className="weather-caption">Mide el rumbo perpendicular al vidrio y hacia afuera, con referencia al norte verdadero. Las coordenadas se usan para consultar Open‑Meteo.</p>
      {message && <p className="weather-caption" role="status">{message}</p>}
    </details>
  </section>;
}
