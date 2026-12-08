const API_BASE_URL = (window.IOT_API_BASE_URL || "http://localhost:5000").replace(/\/$/, "");
const POLL_INTERVAL_MS = 5000;
const TEMPERATURE_LIMIT = 30;
const LOW_WATER_LIMIT = 20;
const SENSOR_STALE_MS = 30000;
const SVG_NS = "http://www.w3.org/2000/svg";
let isRefreshing = false;

const elements = {
  connection: document.getElementById("connection-pill"),
  connectionLabel: document.getElementById("connection-label"),
  temperature: document.getElementById("temperature-value"),
  temperatureNote: document.getElementById("temperature-note"),
  temperatureState: document.getElementById("temperature-state"),
  humidity: document.getElementById("humidity-value"),
  water: document.getElementById("water-value"),
  deviceCard: document.getElementById("device-card"),
  deviceState: document.getElementById("device-state"),
  device: document.getElementById("device-value"),
  lastSeen: document.getElementById("last-seen"),

  chartDescription: document.getElementById("chart-desc"),
  chartGrid: document.getElementById("chart-grid"),
  chartYLabels: document.getElementById("chart-y-labels"),
  chartXLabels: document.getElementById("chart-x-labels"),
  chartThreshold: document.getElementById("chart-threshold"),
  chartThresholdLabel: document.getElementById("chart-threshold-label"),
  chartLine: document.getElementById("chart-line"),
  chartPoint: document.getElementById("chart-current-point"),
  chartEmpty: document.getElementById("chart-empty"),
  chartCount: document.getElementById("chart-reading-count"),
  historyBody: document.getElementById("history-body"),
  historyCount: document.getElementById("history-count"),
  alertStatus: document.getElementById("alert-status"),
  alertCount: document.getElementById("alert-count"),
  dataSource: document.getElementById("data-source"),
  lastUpdated: document.getElementById("last-updated"),
};

function numericValue(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function formatted(value, digits = 1) {
  const number = numericValue(value);
  return number === null ? "–" : number.toFixed(digits);
}

function formattedTime(value) {
  if (!value) return "–";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "–" : date.toLocaleString("es-CO", { dateStyle: "short", timeStyle: "medium" });
}

function setConnection(online, message) {
  elements.connection.dataset.state = online ? "online" : "offline";
  elements.connectionLabel.textContent = message;
}

async function fetchJson(path) {
  const response = await fetch(`${API_BASE_URL}${path}`, { headers: { Accept: "application/json" } });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `Error HTTP ${response.status}`);
  return body;
}

function renderCurrent(reading) {
  if (!reading) {
    elements.temperature.textContent = "–";
    elements.humidity.textContent = "–";
    elements.water.textContent = "–";
    elements.device.textContent = "esperando dispositivo";
    elements.deviceState.textContent = "Esperando sensor";
    elements.deviceCard.dataset.state = "unknown";
    elements.temperatureNote.textContent = "Aún no se han recibido datos";
    elements.temperatureState.textContent = "Esperando lectura";
    elements.temperatureState.dataset.state = "unknown";
    elements.lastSeen.textContent = "Sin lecturas recibidas";
    renderAlerts(null);
    return;
  }

  const temperature = numericValue(reading.temperature);
  const humidity = numericValue(reading.humidity);
  const water = numericValue(reading.water_level);
  const receivedAt = new Date(reading.received_at).getTime();
  const age = Date.now() - receivedAt;
  const deviceIsFresh = Number.isFinite(receivedAt) && age >= -SENSOR_STALE_MS && age <= SENSOR_STALE_MS;

  elements.temperature.textContent = formatted(temperature);
  elements.humidity.textContent = formatted(humidity);
  elements.water.textContent = formatted(water);
  elements.device.textContent = reading.device_id || "sensor sin nombre";
  elements.deviceState.textContent = deviceIsFresh ? "Sensor activo" : "Sin lectura reciente";
  elements.deviceCard.dataset.state = deviceIsFresh ? "active" : "stale";
  elements.temperatureNote.textContent = temperature === null
    ? "Esta lectura no incluye temperatura"
    : temperature > TEMPERATURE_LIMIT ? "Supera el límite de 30 °C" : "Dentro del límite de 30 °C";
  elements.temperatureState.textContent = temperature === null
    ? "Sin medición"
    : temperature > TEMPERATURE_LIMIT ? "Sobre el umbral" : "Dentro del umbral";
  elements.temperatureState.dataset.state = temperature === null
    ? "unknown"
    : temperature > TEMPERATURE_LIMIT ? "warning" : "normal";
  elements.lastSeen.textContent = `Recibido ${formattedTime(reading.received_at)}`;
  renderAlerts(reading);
}

function renderAlerts(reading) {
  if (!reading) {
    elements.alertCount.textContent = "0";
    elements.alertCount.dataset.alert = "false";
    elements.alertStatus.dataset.severity = "unknown";
    const icon = document.createElement("span");
    icon.className = "alert-status-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.dataset.state = "unknown";
    const message = document.createElement("span");
    message.textContent = "Esperando datos del sensor";
    elements.alertStatus.replaceChildren(icon, message);
    return;
  }

  const alerts = [];
  const temperature = numericValue(reading.temperature);
  const water = numericValue(reading.water_level);
  if (temperature !== null && temperature > TEMPERATURE_LIMIT) alerts.push("Temperatura sobre 30 °C");
  if (water !== null && water < LOW_WATER_LIMIT) alerts.push("Nivel de agua bajo");

  elements.alertCount.textContent = String(alerts.length);
  elements.alertCount.dataset.alert = String(alerts.length > 0);
  elements.alertStatus.dataset.severity = alerts.length ? "warning" : "normal";
  const icon = document.createElement("span");
  icon.className = "alert-status-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.dataset.state = alerts.length ? "warning" : "normal";
  const message = document.createElement("span");
  message.textContent = alerts.length ? alerts.join(" · ") : "Todas las lecturas dentro del umbral";
  elements.alertStatus.replaceChildren(icon, message);
}

function renderHistory(readings) {
  elements.historyCount.textContent = `${readings.length} ${readings.length === 1 ? "registro" : "registros"}`;
  elements.chartCount.textContent = `${readings.length} ${readings.length === 1 ? "lectura" : "lecturas"}`;
  if (!readings.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.className = "empty-row";
    cell.colSpan = 5;
    cell.textContent = "Aún no hay lecturas guardadas.";
    row.append(cell);
    elements.historyBody.replaceChildren(row);
    drawChart([]);
    return;
  }

  const rows = readings.map((reading) => {
    const row = document.createElement("tr");
    const values = [
      ["Hora de recepción", formattedTime(reading.received_at)],
      ["Dispositivo", reading.device_id || "Sensor sin nombre"],
      ["Temperatura", numericValue(reading.temperature) === null ? "–" : `${formatted(reading.temperature)} °C`],
      ["Humedad", numericValue(reading.humidity) === null ? "–" : `${formatted(reading.humidity)} %`],
      ["Nivel de agua", numericValue(reading.water_level) === null ? "–" : `${formatted(reading.water_level)} %`],
    ];
    values.forEach(([label, value]) => {
      const cell = document.createElement("td");
      cell.dataset.label = label;
      cell.textContent = value;
      row.append(cell);
    });
    return row;
  });
  elements.historyBody.replaceChildren(...rows);
  drawChart(readings.filter((reading) => numericValue(reading.temperature) !== null));
}

function niceStep(value) {
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const normalized = value / magnitude;
  const factor = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return factor * magnitude;
}

function svgElement(name, attributes, text) {
  const element = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
  if (text !== undefined) element.textContent = text;
  return element;
}

function timeLabel(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "–"
    : date.toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function drawChart(readings) {
  const ordered = readings.slice().reverse();
  const values = ordered.map((reading) => numericValue(reading.temperature));
  elements.chartEmpty.hidden = values.length > 0;
  elements.chartGrid.replaceChildren();
  elements.chartYLabels.replaceChildren();
  elements.chartXLabels.replaceChildren();
  elements.chartLine.setAttribute("d", "");
  elements.chartPoint.setAttribute("visibility", "hidden");
  elements.chartThreshold.setAttribute("visibility", "hidden");
  elements.chartThresholdLabel.setAttribute("visibility", "hidden");
  if (!values.length) {
    elements.chartDescription.textContent = "Aún no hay lecturas de temperatura para mostrar.";
    return;
  }

  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const padding = rawMin === rawMax
    ? Math.max(Math.abs(rawMin) * 0.04, 1)
    : Math.max((rawMax - rawMin) * 0.15, 0.5);
  const rawDomainMin = rawMin - padding;
  const rawDomainMax = rawMax + padding;
  const step = niceStep((rawDomainMax - rawDomainMin) / 4);
  const domainMin = Math.floor(rawDomainMin / step) * step;
  const domainMax = Math.ceil(rawDomainMax / step) * step;
  const top = 20;
  const bottom = 166;
  const left = 54;
  const right = 682;
  const precision = step < 1 ? 1 : 0;
  const ticks = [];

  for (let value = domainMin; value <= domainMax + step * 0.001 && ticks.length < 7; value += step) {
    ticks.push(Number(value.toFixed(precision)));
  }

  ticks.forEach((value) => {
    const y = bottom - ((value - domainMin) / (domainMax - domainMin)) * (bottom - top);
    elements.chartGrid.append(svgElement("line", { x1: left, y1: y, x2: right, y2: y }));
    elements.chartYLabels.append(svgElement("text", { x: left - 10, y, "text-anchor": "end" }, String(value)));
  });

  if (TEMPERATURE_LIMIT >= domainMin && TEMPERATURE_LIMIT <= domainMax) {
    const thresholdY = bottom - ((TEMPERATURE_LIMIT - domainMin) / (domainMax - domainMin)) * (bottom - top);
    elements.chartThreshold.setAttribute("x1", left);
    elements.chartThreshold.setAttribute("x2", right);
    elements.chartThreshold.setAttribute("y1", thresholdY);
    elements.chartThreshold.setAttribute("y2", thresholdY);
    elements.chartThreshold.setAttribute("visibility", "visible");
    elements.chartThresholdLabel.setAttribute("x", right - 2);
    elements.chartThresholdLabel.setAttribute("y", thresholdY - 6);
    elements.chartThresholdLabel.setAttribute("visibility", "visible");
  }

  const points = values.map((value, index) => ({
    x: values.length === 1 ? (left + right) / 2 : left + index * ((right - left) / (values.length - 1)),
    y: bottom - ((value - domainMin) / (domainMax - domainMin)) * (bottom - top),
  }));
  elements.chartLine.setAttribute("d", points.map((point, index) => `${index ? "L" : "M"} ${point.x} ${point.y}`).join(" "));
  const latestPoint = points[points.length - 1];
  elements.chartPoint.setAttribute("cx", latestPoint.x);
  elements.chartPoint.setAttribute("cy", latestPoint.y);
  elements.chartPoint.setAttribute("visibility", "visible");

  const labelIndexes = [...new Set([0, Math.round((values.length - 1) / 3), Math.round(2 * (values.length - 1) / 3), values.length - 1])];
  labelIndexes.forEach((index) => {
    const x = points[index].x;
    elements.chartXLabels.append(svgElement("text", { x, y: 198, "text-anchor": index === 0 ? "start" : index === values.length - 1 ? "end" : "middle" }, timeLabel(ordered[index].received_at)));
  });

  elements.chartDescription.textContent = `Tendencia de ${values.length} lecturas; temperatura entre ${formatted(rawMin)} y ${formatted(rawMax)} grados Celsius.`;
}

async function refresh() {
  if (isRefreshing) return;
  isRefreshing = true;
  try {
    const [latest, history] = await Promise.all([
      fetchJson("/sensor-data/latest"),
      fetchJson("/sensor-data/history?limit=10"),
    ]);
    setConnection(true, "API disponible");
    renderCurrent(latest.data);
    renderHistory(history.data || []);
    elements.dataSource.textContent = latest.source === "redis" ? "Redis (caché)" : "MongoDB";
    elements.lastUpdated.textContent = `Última consulta: ${new Date().toLocaleTimeString("es-CO")}`;
  } catch (error) {
    setConnection(false, "API sin respuesta");
    elements.dataSource.textContent = error.message;
  } finally {
    isRefreshing = false;
  }
}

document.getElementById("api-address").textContent = API_BASE_URL;
document.getElementById("current-date").textContent = new Date().toLocaleDateString("es-CO", { day: "2-digit", month: "short", year: "numeric" }).toUpperCase();
refresh();
window.setInterval(refresh, POLL_INTERVAL_MS);
