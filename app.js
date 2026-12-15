// --- Global Error Capturer (Logs to local HTTP server console) ---
window.onerror = function(message, source, lineno, colno, error) {
  const errStr = `[BROWSER JS ERROR] ${message} at ${source}:${lineno}:${colno}`;
  console.error(errStr);
  fetch(`/log-error?msg=${encodeURIComponent(errStr)}`).catch(() => {});
};

// --- Canvas roundRect Polyfill ---
if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    if (w < 2 * r) r = w / 2;
    if (h < 2 * r) r = h / 2;
    this.beginPath();
    this.moveTo(x + r, y);
    this.arcTo(x + w, y, x + w, y + h, r);
    this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r);
    this.arcTo(x, y, x + w, y, r);
    this.closePath();
    return this;
  };
}

/**
 * CanSat Ground Control Software (GCS) - Core Logic & Visualizations
 * Developed for India Space Lab. Runs 100% offline.
 */

// --- Global Application State ---
const state = {
  telemetryActive: false,
  isConnected: false,
  startTime: null,       // Telemetry start timestamp
  elapsedTime: 0,        // Mission Elapsed Time in ms
  packetCount: 0,
  flightPhase: "PRE-LAUNCH",
  errorCode: "0000",
  missionHealth: 100.0,
  
  // Accumulated Telemetry History (for CSV export and charts)
  history: [],
  
  // Current Live Sensor Variables
  telemetry: {
    altitude: 0.0,        // m (Start at 0m)
    maxAltitude: 0.0,
    temperature: 28.5,    // °C
    maxTemperature: 28.5,
    pressure: 101325,     // Pa
    minPressure: 101325,
    battery: 100,         // %
    voltage: 5.05,        // V
    latitude: 13.0827,    // °N (Chennai Space Center mock coordinates)
    longitude: 80.2707,   // °E
    speed: 0.0,           // m/s
    maxSpeed: 0.0,
    rssi: -32,            // dBm
    roll: 0.0,            // Degrees
    pitch: 0.0,
    yaw: 125.0
  },

  // State Machine Variables
  simulationTick: 0,
  manualSeparationTriggered: false,
  parachuteDeployed: false,
  redundantActivated: false,
  gpsZoom: 1.0,
  gpsOffset: { x: 0, y: 0 }
};

// Target Coordinates
const LAUNCH_SITE = { lat: 13.0827, lng: 80.2707 };
const LANDING_SITE = { lat: 13.0895, lng: 80.2815 };

// HTML Elements Cache (using getters to defer query until accessed)
const elements = {
  get btnStart() { return document.getElementById('btn-start'); },
  get btnStop() { return document.getElementById('btn-stop'); },
  get btnSync() { return document.getElementById('btn-sync'); },
  get btnReset() { return document.getElementById('btn-reset'); },
  get btnExportCsv() { return document.getElementById('btn-export-csv'); },
  get btnExportGraph() { return document.getElementById('btn-export-graph'); },
  
  get btnSeparation() { return document.getElementById('btn-separation'); },
  get btnParachute() { return document.getElementById('btn-parachute'); },
  get btnRedundant() { return document.getElementById('btn-redundant'); },
  get commandStatus() { return document.getElementById('command-status'); },
  
  get statusDot() { return document.getElementById('status-dot'); },
  get statusText() { return document.getElementById('status-text'); },
  get metTimer() { return document.getElementById('met-timer'); },
  get utcClock() { return document.getElementById('utc-clock'); },
  
  get flightPhase() { return document.getElementById('flight-phase'); },
  get packetCounter() { return document.getElementById('packet-counter'); },
  get errorCode() { return document.getElementById('error-code'); },
  get missionHealth() { return document.getElementById('mission-health'); },
  
  get consoleLog() { return document.getElementById('console-log'); },
  get pingIndicator() { return document.getElementById('ping-indicator'); },
  get pingTimer() { return document.getElementById('ping-timer'); },
  
  // Telemetry display fields
  get valAltitude() { return document.getElementById('val-altitude'); },
  get maxAltitude() { return document.getElementById('max-altitude'); },
  get trendAltitude() { return document.getElementById('trend-altitude'); },
  
  get valTemp() { return document.getElementById('val-temp'); },
  get maxTemp() { return document.getElementById('max-temp'); },
  get trendTemp() { return document.getElementById('trend-temp'); },
  
  get valPressure() { return document.getElementById('val-pressure'); },
  get minPressure() { return document.getElementById('min-pressure'); },
  get trendPressure() { return document.getElementById('trend-pressure'); },
  
  get valBattery() { return document.getElementById('val-battery'); },
  get batteryFill() { return document.getElementById('battery-fill'); },
  
  get valVoltage() { return document.getElementById('val-voltage'); },
  get devVoltage() { return document.getElementById('dev-voltage'); },
  
  get valLat() { return document.getElementById('val-lat'); },
  get valLong() { return document.getElementById('val-long'); },
  
  get valSpeed() { return document.getElementById('val-speed'); },
  get maxSpeed() { return document.getElementById('max-speed'); },
  get trendSpeed() { return document.getElementById('trend-speed'); },
  
  get valPacket() { return document.getElementById('val-packet'); },
  get pktLoss() { return document.getElementById('pkt-loss'); },
  
  get valRssi() { return document.getElementById('val-rssi'); },
  get rssiQuality() { return document.getElementById('rssi-quality'); },
  
  // Numerical attitude
  get valRoll() { return document.getElementById('val-roll'); },
  get valPitch() { return document.getElementById('val-pitch'); },
  get valYaw() { return document.getElementById('val-yaw'); },
  
  // Map coordinates overlay
  get mapOverlayLat() { return document.getElementById('map-overlay-lat'); },
  get mapOverlayLng() { return document.getElementById('map-overlay-lng'); },
  get mapOverlayAlt() { return document.getElementById('map-overlay-alt'); },
  
  // HUD video
  get videoHudVolt() { return document.getElementById('video-hud-volt'); },
  get videoHudTime() { return document.getElementById('video-hud-time'); },
  get videoNoiseElement() { return document.getElementById('video-noise-element'); }
};

// Intervals
let telemetryInterval = null;
let clockInterval = null;
let videoRenderInterval = null;
let mapRenderInterval = null;

// Audio Beep generator (to make the dashboard sound authentic!)
function playBeep(freq = 1200, duration = 0.05, type = 'sine', volume = 0.08) {
  try {
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    
    oscillator.type = type;
    oscillator.frequency.value = freq;
    gainNode.gain.setValueAtTime(volume, audioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.00001, audioCtx.currentTime + duration);
    
    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    
    oscillator.start();
    oscillator.stop(audioCtx.currentTime + duration);
  } catch (e) {
    // AudioContext blocked or not supported
  }
}

// --- Console Log Helper ---
function logToConsole(message, type = 'system') {
  const timestamp = new Date().toLocaleTimeString('en-US', { hour12: false });
  const entry = document.createElement('div');
  entry.className = `log-entry ${type}`;
  entry.innerHTML = `<span class="timestamp">[${timestamp}]</span> ${message}`;
  elements.consoleLog.appendChild(entry);
  
  // Cap at 100 entries for memory
  while (elements.consoleLog.children.length > 100) {
    elements.consoleLog.removeChild(elements.consoleLog.firstChild);
  }
  
  // Auto scroll
  elements.consoleLog.scrollTop = elements.consoleLog.scrollHeight;
}

// --- Realtime Clock Updates ---
function updateClocks() {
  const now = new Date();
  
  // UTC Time format HH:MM:SS
  const hours = String(now.getUTCHours()).padStart(2, '0');
  const minutes = String(now.getUTCMinutes()).padStart(2, '0');
  const seconds = String(now.getUTCSeconds()).padStart(2, '0');
  elements.utcClock.textContent = `${hours}:${minutes}:${seconds}`;

  // Update video HUD timer
  elements.videoHudTime.textContent = `${hours}:${minutes}:${seconds}`;

  // MET (Mission Elapsed Time)
  if (state.telemetryActive && state.startTime) {
    state.elapsedTime = Date.now() - state.startTime;
    
    const metTotalSec = Math.floor(state.elapsedTime / 1000);
    const metH = String(Math.floor(metTotalSec / 3600)).padStart(2, '0');
    const metM = String(Math.floor((metTotalSec % 3600) / 60)).padStart(2, '0');
    const metS = String(metTotalSec % 60).padStart(2, '0');
    
    elements.metTimer.textContent = `${metH}:${metM}:${metS}`;
  }
}

// --- Custom Live Canvas Chart Class ---
class TelemetryChart {
  constructor(canvasId, label, lineColor, minVal, maxVal, unit) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas.getContext('2d');
    this.label = label;
    this.lineColor = lineColor;
    this.minVal = minVal;
    this.maxVal = maxVal;
    this.unit = unit;
    this.dataPoints = []; // items of { packet: X, value: Y }
    this.maxCapacity = 45;
    
    // Mouse hover coordinates
    this.hoverIndex = -1;
    
    // Attach mouse listeners
    this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
    this.canvas.addEventListener('mouseleave', () => this.handleMouseLeave());
    
    // Initialize Resize observer
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.parentNode.getBoundingClientRect();
    this.canvas.width = rect.width * dpr;
    this.canvas.height = rect.height * dpr;
    this.ctx.scale(dpr, dpr);
    this.width = rect.width;
    this.height = rect.height;
    this.render();
  }

  addData(packet, value) {
    this.dataPoints.push({ packet, value });
    if (this.dataPoints.length > this.maxCapacity) {
      this.dataPoints.shift();
    }
    this.render();
  }

  clear() {
    this.dataPoints = [];
    this.render();
  }

  handleMouseMove(e) {
    if (this.dataPoints.length < 2) return;
    
    const rect = this.canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    
    const paddingLeft = 45;
    const paddingRight = 15;
    const plotWidth = this.width - paddingLeft - paddingRight;
    
    // Find closest index
    let closestIdx = -1;
    let minDiff = Infinity;
    
    for (let i = 0; i < this.dataPoints.length; i++) {
      const x = paddingLeft + (i / (this.dataPoints.length - 1)) * plotWidth;
      const diff = Math.abs(mouseX - x);
      if (diff < minDiff) {
        minDiff = diff;
        closestIdx = i;
      }
    }
    
    if (closestIdx !== -1 && minDiff < plotWidth / this.dataPoints.length) {
      this.hoverIndex = closestIdx;
      this.render();
    }
  }

  handleMouseLeave() {
    this.hoverIndex = -1;
    this.render();
  }

  render() {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    
    if (!w || !h) return;
    
    ctx.clearRect(0, 0, w, h);
    
    const paddingTop = 20;
    const paddingBottom = 25;
    const paddingLeft = 45;
    const paddingRight = 15;
    
    const plotWidth = w - paddingLeft - paddingRight;
    const plotHeight = h - paddingTop - paddingBottom;
    
    // 1. Draw Grid Lines & Background
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.04)';
    ctx.lineWidth = 1;
    
    // Horizontal Grid Lines & Labels
    const gridLines = 4;
    
    // Calculate dynamic scaling boundaries
    let currentMin = this.minVal;
    let currentMax = this.maxVal;
    
    if (this.dataPoints.length > 0) {
      const values = this.dataPoints.map(d => d.value);
      const minData = Math.min(...values);
      const maxData = Math.max(...values);
      const padding = (maxData - minData) * 0.15 || 1.0;
      
      currentMin = Math.min(this.minVal, minData - padding);
      currentMax = Math.max(this.maxVal, maxData + padding);
    }
    
    const valRange = currentMax - currentMin;
    
    for (let i = 0; i <= gridLines; i++) {
      const y = paddingTop + plotHeight - (i / gridLines) * plotHeight;
      ctx.beginPath();
      ctx.moveTo(paddingLeft, y);
      ctx.lineTo(w - paddingRight, y);
      ctx.stroke();
      
      // Draw dynamic Y value labels
      const val = currentMin + (i / gridLines) * valRange;
      ctx.fillStyle = '#708090';
      ctx.font = '10px "Share Tech Mono"';
      ctx.textAlign = 'right';
      ctx.fillText(val.toFixed(valRange > 10 ? 0 : 1) + this.unit, paddingLeft - 8, y + 4);
    }
    
    // Draw Axis lines
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.2)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(paddingLeft, paddingTop);
    ctx.lineTo(paddingLeft, h - paddingBottom);
    ctx.lineTo(w - paddingRight, h - paddingBottom);
    ctx.stroke();
    
    // X Label (Time / Packet)
    ctx.fillStyle = '#708090';
    ctx.font = '10px "Share Tech Mono"';
    ctx.textAlign = 'center';
    ctx.fillText('HISTORY WINDOW (PACKETS)', w / 2 + 15, h - 8);
    
    if (this.dataPoints.length < 2) {
      ctx.fillStyle = '#708090';
      ctx.font = '12px "Share Tech Mono"';
      ctx.textAlign = 'center';
      ctx.fillText('AWAITING DATA LINK...', w / 2 + 15, h / 2);
      return;
    }
    
    // 2. Draw Data Area (Gradient Fill) & Line
    const dataLen = this.dataPoints.length;
    
    ctx.beginPath();
    for (let i = 0; i < dataLen; i++) {
      const x = paddingLeft + (i / (dataLen - 1)) * plotWidth;
      const yVal = this.dataPoints[i].value;
      const y = paddingTop + plotHeight - ((yVal - currentMin) / valRange) * plotHeight;
      
      if (i === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    }
    
    // Shadow glow styling
    ctx.shadowBlur = 8;
    ctx.shadowColor = this.lineColor;
    ctx.strokeStyle = this.lineColor;
    ctx.lineWidth = 2;
    ctx.stroke();
    
    // Reset shadow
    ctx.shadowBlur = 0;
    
    // Fill Gradient below line
    ctx.lineTo(paddingLeft + plotWidth, paddingTop + plotHeight);
    ctx.lineTo(paddingLeft, paddingTop + plotHeight);
    ctx.closePath();
    
    const grad = ctx.createLinearGradient(0, paddingTop, 0, paddingTop + plotHeight);
    grad.addColorStop(0, this.lineColor.replace('1)', '0.15)'));
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fill();
    
    // 3. Draw Hover Tooltip if active
    if (this.hoverIndex !== -1 && this.hoverIndex < dataLen) {
      const dPoint = this.dataPoints[this.hoverIndex];
      const hX = paddingLeft + (this.hoverIndex / (dataLen - 1)) * plotWidth;
      const hY = paddingTop + plotHeight - ((dPoint.value - currentMin) / valRange) * plotHeight;
      
      // Vertical indicator line
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.4)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(hX, paddingTop);
      ctx.lineTo(hX, h - paddingBottom);
      ctx.stroke();
      ctx.setLineDash([]);
      
      // Node marker dot
      ctx.fillStyle = this.lineColor;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(hX, hY, 4.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      
      // Render text popover
      const tooltipText = `Pkt #${dPoint.packet}: ${dPoint.value.toFixed(1)}${this.unit}`;
      ctx.font = '10px "Share Tech Mono"';
      ctx.fillStyle = '#060913';
      
      const txtWidth = ctx.measureText(tooltipText).width + 12;
      const txtH = 18;
      let boxX = hX - txtWidth / 2;
      let boxY = hY - 26;
      
      // Constrain box within bounds
      if (boxX < paddingLeft) boxX = paddingLeft;
      if (boxX + txtWidth > w) boxX = w - txtWidth;
      if (boxY < paddingTop) boxY = hY + 10;
      
      ctx.fillStyle = 'rgba(0, 240, 255, 0.9)';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, txtWidth, txtH, 4);
      ctx.fill();
      ctx.stroke();
      
      ctx.fillStyle = '#060913';
      ctx.textAlign = 'center';
      ctx.fillText(tooltipText, boxX + txtWidth / 2, boxY + 12);
    }
  }
}

// Instantiate Charts
let altChart, tempChart, pressChart;
function initCharts() {
  altChart = new TelemetryChart('chart-altitude', 'Altitude', 'rgba(0, 240, 255, 1)', 0, 200, 'm');
  tempChart = new TelemetryChart('chart-temperature', 'Temperature', 'rgba(255, 170, 0, 1)', 0, 35, '°C');
  pressChart = new TelemetryChart('chart-pressure', 'Barometric Pressure', 'rgba(157, 78, 221, 1)', 80000, 101325, 'Pa');
}

// --- Artificial Horizon Render (Attitude Indicator) ---
function renderHorizon() {
  const canvas = document.getElementById('canvas-horizon');
  const ctx = canvas.getContext('2d');
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const r = canvas.width / 2 - 4;
  
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  
  // Extract roll & pitch (in radians)
  const rollRad = (state.telemetry.roll * Math.PI) / 180;
  // Map Pitch -30 to +30 degrees to -r to +r displacement pixels
  const pitchOffset = (state.telemetry.pitch / 30) * (r * 0.7);
  
  ctx.save();
  // Clip drawing inside the circle ring
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  ctx.clip();
  
  // Rotate and shift for sky/ground division
  ctx.translate(cx, cy);
  ctx.rotate(-rollRad);
  ctx.translate(0, pitchOffset);
  
  // Sky rectangle (deep space cyan-blue gradient)
  const skyGrad = ctx.createLinearGradient(0, -r * 2, 0, 0);
  skyGrad.addColorStop(0, '#001a33');
  skyGrad.addColorStop(1, '#006699');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-r * 2, -r * 2, r * 4, r * 2);
  
  // Ground rectangle (earth aerospace grey-brown gradient)
  const groundGrad = ctx.createLinearGradient(0, 0, 0, r * 2);
  groundGrad.addColorStop(0, '#221a0f');
  groundGrad.addColorStop(1, '#0f0c08');
  ctx.fillStyle = groundGrad;
  ctx.fillRect(-r * 2, 0, r * 4, r * 2);
  
  // Division line (white horizon)
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-r, 0);
  ctx.lineTo(r, 0);
  ctx.stroke();
  
  // Pitch Ladder scale marks
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
  ctx.font = '8px "Share Tech Mono"';
  ctx.textAlign = 'center';
  ctx.lineWidth = 1;
  
  const pitchSteps = [-30, -20, -10, 10, 20, 30];
  pitchSteps.forEach(deg => {
    const yOffset = -(deg / 30) * (r * 0.7);
    const lineLen = Math.abs(deg) % 20 === 0 ? 30 : 16;
    
    ctx.beginPath();
    ctx.moveTo(-lineLen / 2, yOffset);
    ctx.lineTo(lineLen / 2, yOffset);
    ctx.stroke();
    
    // Tick endings
    ctx.beginPath();
    ctx.moveTo(-lineLen / 2, yOffset);
    ctx.lineTo(-lineLen / 2, yOffset + (deg > 0 ? 4 : -4));
    ctx.moveTo(lineLen / 2, yOffset);
    ctx.lineTo(lineLen / 2, yOffset + (deg > 0 ? 4 : -4));
    ctx.stroke();
    
    ctx.fillText(`${Math.abs(deg)}°`, -lineLen / 2 - 10, yOffset + 3);
    ctx.fillText(`${Math.abs(deg)}°`, lineLen / 2 + 10, yOffset + 3);
  });
  
  ctx.restore();
  
  // --- Static Overlays (Drawn relative to raw canvas center) ---
  
  // Draw outer bezel and tick marks
  ctx.strokeStyle = 'rgba(0, 240, 255, 0.3)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, 2 * Math.PI);
  ctx.stroke();
  
  // Outer roll pointer scale tickmarks (0, 10, 20, 30, 45, 60, -10, etc)
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = '#00f0ff';
  ctx.fillStyle = '#00f0ff';
  ctx.lineWidth = 1;
  
  const ticks = [0, 10, 20, 30, 45, 60, 120, 135, 150, 160, 170, 180, 190, 200, 210, 225, 240, 300, 315, 330, 340, 350];
  ticks.forEach(angle => {
    const rad = (angle * Math.PI) / 180;
    const len = angle % 30 === 0 ? 8 : 4;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.lineTo(0, -r + len);
    ctx.stroke();
    ctx.rotate((10 * Math.PI) / 180); // incremental rotation, simplier logic
  });
  ctx.restore();
  
  // Center plane marker (static aircraft icon in yellow-orange)
  ctx.strokeStyle = '#ff9900';
  ctx.lineWidth = 3;
  ctx.fillStyle = '#ff9900';
  ctx.shadowBlur = 4;
  ctx.shadowColor = '#ff9900';
  
  ctx.beginPath();
  // Left wing
  ctx.moveTo(cx - 45, cy);
  ctx.lineTo(cx - 15, cy);
  ctx.lineTo(cx - 15, cy + 6);
  // Center dot
  ctx.moveTo(cx - 3, cy);
  ctx.arc(cx, cy, 2, 0, 2 * Math.PI);
  // Right wing
  ctx.moveTo(cx + 15, cy);
  ctx.lineTo(cx + 45, cy);
  ctx.lineTo(cx + 15, cy + 6);
  
  ctx.stroke();
  ctx.shadowBlur = 0;
}

// --- GPS Radar Map Render ---
class GPSRadarMap {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas.getContext('2d');
    
    this.zoom = 1.0;
    this.offsetX = 0;
    this.offsetY = 0;
    
    this.isDragging = false;
    this.startX = 0;
    this.startY = 0;
    
    // Navigation actions
    document.getElementById('btn-zoom-in').addEventListener('click', () => { this.zoom *= 1.25; this.render(); playBeep(900, 0.04); });
    document.getElementById('btn-zoom-out').addEventListener('click', () => { this.zoom /= 1.25; this.render(); playBeep(700, 0.04); });
    document.getElementById('btn-center').addEventListener('click', () => { this.resetMap(); this.render(); playBeep(800, 0.05); });
    
    // Drag to Pan listeners
    this.canvas.addEventListener('mousedown', (e) => this.dragStart(e));
    this.canvas.addEventListener('mousemove', (e) => this.dragMove(e));
    window.addEventListener('mouseup', () => this.dragEnd());
    
    // Wheel zoom
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.deltaY < 0) {
        this.zoom *= 1.1;
      } else {
        this.zoom /= 1.1;
      }
      this.render();
    });
    
    this.resetMap();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resetMap() {
    this.zoom = 1.0;
    this.offsetX = 0;
    this.offsetY = 0;
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.parentNode.getBoundingClientRect();
    this.canvas.width = rect.width * dpr;
    this.canvas.height = rect.height * dpr;
    this.ctx.scale(dpr, dpr);
    this.width = rect.width;
    this.height = rect.height;
    this.render();
  }

  dragStart(e) {
    const rect = this.canvas.getBoundingClientRect();
    this.isDragging = true;
    this.startX = e.clientX - rect.left - this.offsetX;
    this.startY = e.clientY - rect.top - this.offsetY;
  }

  dragMove(e) {
    if (!this.isDragging) return;
    const rect = this.canvas.getBoundingClientRect();
    this.offsetX = e.clientX - rect.left - this.startX;
    this.offsetY = e.clientY - rect.top - this.startY;
    this.render();
  }

  dragEnd() {
    this.isDragging = false;
  }

  // LatLng to Screen Coordinates Projection
  // Origin (center) sits at LAUNCH_SITE
  project(lat, lng) {
    const cx = this.width / 2 + this.offsetX;
    const cy = this.height / 2 + this.offsetY;
    
    // Roughly translate scale: 1 degree latitude = 111,000 meters.
    // Map window fits approx ~1500m area when zoom=1
    const baseScale = Math.min(this.width, this.height) * 15; // px per degree
    const scale = baseScale * this.zoom;
    
    const dx = (lng - LAUNCH_SITE.lng) * Math.cos((LAUNCH_SITE.lat * Math.PI) / 180);
    const dy = (lat - LAUNCH_SITE.lat);
    
    // Invert Y because lat goes positive upwards, canvas goes positive downwards
    const x = cx + dx * scale;
    const y = cy - dy * scale;
    
    return { x, y };
  }

  render() {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    
    if (!w || !h) return;
    
    ctx.clearRect(0, 0, w, h);
    
    // Draw grid background
    const cx = w / 2 + this.offsetX;
    const cy = h / 2 + this.offsetY;
    
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.05)';
    ctx.lineWidth = 1;
    
    // Grid Lines based on pan
    const step = 40 * this.zoom;
    const startX = cx % step;
    for (let x = startX; x < w; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    const startY = cy % step;
    for (let y = startY; y < h; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    
    // Dynamic concentric distance radar rings
    const ringRadius = [100, 200, 300, 400, 500];
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.1)';
    ctx.font = '8px "Share Tech Mono"';
    ctx.fillStyle = 'rgba(0, 240, 255, 0.4)';
    ctx.textAlign = 'left';
    
    ringRadius.forEach(rMeters => {
      // Map meters to coordinate degrees: 111000 meters ~ 1 deg
      const degRadius = rMeters / 111000;
      const screenPos = this.project(LAUNCH_SITE.lat + degRadius, LAUNCH_SITE.lng);
      const radPx = Math.abs(cy - screenPos.y);
      
      ctx.beginPath();
      ctx.arc(cx, cy, radPx, 0, 2 * Math.PI);
      ctx.stroke();
      
      // Radius Label
      ctx.fillText(`${rMeters}m`, cx + radPx + 3, cy - 3);
    });
    
    // Radar Compass Crosshairs
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.15)';
    ctx.beginPath();
    ctx.moveTo(cx, 10); ctx.lineTo(cx, h - 10);
    ctx.moveTo(10, cy); ctx.lineTo(w - 10, cy);
    ctx.stroke();
    
    // Radar Sweep Line (Rotating sci-fi overlay)
    const sweepAngle = (Date.now() / 1500) % (2 * Math.PI);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(sweepAngle);
    
    // Gradient wedge
    const sweepGrad = ctx.createRadialGradient(0, 0, 10, 0, 0, Math.max(w, h));
    sweepGrad.addColorStop(0, 'rgba(0, 240, 255, 0.15)');
    sweepGrad.addColorStop(0.5, 'rgba(0, 240, 255, 0.02)');
    sweepGrad.addColorStop(1, 'rgba(0, 240, 255, 0)');
    
    ctx.fillStyle = sweepGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, Math.max(w, h), 0, Math.PI / 6); // 30 degree wedge
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    
    // Cardinal direction letters
    ctx.fillStyle = 'rgba(0, 240, 255, 0.7)';
    ctx.font = '10px "Share Tech Mono"';
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, 18);
    ctx.fillText('S', cx, h - 8);
    ctx.fillText('W', 15, cy + 3);
    ctx.fillText('E', w - 15, cy + 3);
    
    // 1. Draw Launch Site Marker
    const lPos = this.project(LAUNCH_SITE.lat, LAUNCH_SITE.lng);
    ctx.fillStyle = '#00a2ff';
    ctx.beginPath();
    ctx.arc(lPos.x, lPos.y, 4, 0, 2 * Math.PI);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.stroke();
    
    ctx.font = '9px "Share Tech Mono"';
    ctx.fillStyle = '#00a2ff';
    ctx.fillText('LAUNCH PAD', lPos.x, lPos.y - 8);
    
    // 2. Draw Target Landing Zone Marker
    const targetPos = this.project(LANDING_SITE.lat, LANDING_SITE.lng);
    ctx.strokeStyle = '#ff3366';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    // Landing Zone crosshair circle
    ctx.arc(targetPos.x, targetPos.y, 8, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(targetPos.x - 12, targetPos.y); ctx.lineTo(targetPos.x + 12, targetPos.y);
    ctx.moveTo(targetPos.x, targetPos.y - 12); ctx.lineTo(targetPos.x, targetPos.y + 12);
    ctx.stroke();
    
    ctx.fillStyle = '#ff3366';
    ctx.fillText('LZ TARGET', targetPos.x, targetPos.y - 14);
    
    // 3. Draw Trailed flight path
    if (state.history.length > 1) {
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.85)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      
      for (let i = 0; i < state.history.length; i++) {
        const pt = state.history[i];
        const screenPos = this.project(pt.lat, pt.lng);
        if (i === 0) {
          ctx.moveTo(screenPos.x, screenPos.y);
        } else {
          ctx.lineTo(screenPos.x, screenPos.y);
        }
      }
      ctx.stroke();
    }
    
    // 4. Draw Current Position
    const curPos = this.project(state.telemetry.latitude, state.telemetry.longitude);
    
    // Outer dynamic pulsing target ring
    const radarPulse = (Date.now() / 300) % 25;
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(curPos.x, curPos.y, 8 + radarPulse, 0, 2 * Math.PI);
    ctx.stroke();
    
    // Inner Solid Marker dot
    ctx.fillStyle = '#00f0ff';
    ctx.shadowBlur = 8;
    ctx.shadowColor = '#00f0ff';
    ctx.beginPath();
    ctx.arc(curPos.x, curPos.y, 5, 0, 2 * Math.PI);
    ctx.fill();
    ctx.shadowBlur = 0;
    
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1;
    ctx.stroke();
    
    ctx.font = '10px "Orbitron"';
    ctx.fillStyle = '#00f0ff';
    ctx.fillText('CANSAT-1', curPos.x, curPos.y - 12);
  }
}

let gpsMap;
function initMap() {
  gpsMap = new GPSRadarMap('canvas-gps-map');
}

// --- Dynamic 3D wireframe CanSat Video downlink simulation ---
class VideoFeedSimulator {
  constructor(canvasId) {
    this.canvas = document.getElementById(canvasId);
    this.ctx = this.canvas.getContext('2d');
    this.resize();
    window.addEventListener('resize', () => this.resize());
    
    // Model Vertices (Octagonal prism layout)
    // 8 top vertices, 8 bottom vertices, 1 apex antenna
    this.vertices = [];
    const r = 24; // cylinder radius
    const h = 40; // cylinder height
    
    // Top Ring Vertices (0-7)
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      this.vertices.push({ x: r * Math.cos(angle), y: r * Math.sin(angle), z: h / 2 });
    }
    // Bottom Ring Vertices (8-15)
    for (let i = 0; i < 8; i++) {
      const angle = (i * Math.PI) / 4;
      this.vertices.push({ x: r * Math.cos(angle), y: r * Math.sin(angle), z: -h / 2 });
    }
    // Antenna vertex (16)
    this.vertices.push({ x: 0, y: 0, z: h / 2 + 15 });
    // Antenna base vertex (17)
    this.vertices.push({ x: 0, y: 0, z: h / 2 });
    
    // Model Edges definition
    this.edges = [];
    // Top Ring
    for (let i = 0; i < 8; i++) this.edges.push([i, (i + 1) % 8]);
    // Bottom Ring
    for (let i = 0; i < 8; i++) this.edges.push([i + 8, ((i + 1) % 8) + 8]);
    // Verticals connecting rings
    for (let i = 0; i < 8; i++) this.edges.push([i, i + 8]);
    // Antenna
    this.edges.push([16, 17]);
    
    // Internal rotating angle fallback when telemetry is off
    this.fallbackYaw = 0;
    this.fallbackPitch = 0;
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const rect = this.canvas.parentNode.getBoundingClientRect();
    this.canvas.width = rect.width * dpr;
    this.canvas.height = rect.height * dpr;
    this.ctx.scale(dpr, dpr);
    this.width = rect.width;
    this.height = rect.height;
  }

  render() {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    
    if (!w || !h) return;
    
    // Clear screen with custom scanner background grid
    ctx.fillStyle = '#02050b';
    ctx.fillRect(0, 0, w, h);
    
    // Camera grid overlay lines
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.03)';
    ctx.lineWidth = 1;
    const steps = 30;
    for (let x = 0; x < w; x += steps) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let y = 0; y < h; y += steps) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    
    // 3D rotation math
    let roll, pitch, yaw;
    if (state.telemetryActive) {
      roll = (state.telemetry.roll * Math.PI) / 180;
      pitch = (state.telemetry.pitch * Math.PI) / 180;
      yaw = (state.telemetry.yaw * Math.PI) / 180;
    } else {
      // Idle state animations
      this.fallbackYaw += 0.01;
      this.fallbackPitch = Math.sin(Date.now() / 1000) * 0.2;
      roll = 0.02 * Math.sin(Date.now() / 500);
      pitch = this.fallbackPitch;
      yaw = this.fallbackYaw;
    }
    
    // Center point projection
    const cx = w / 2;
    const cy = h / 2;
    const d = 160; // Camera focal depth scale
    
    // Project and translate vertices
    const projected = [];
    this.vertices.forEach(v => {
      // 3D rotation matrix multiplication (Tait-Bryan angles)
      // Roll (x), Pitch (y), Yaw (z)
      
      // Roll
      let x1 = v.x;
      let y1 = v.y * Math.cos(roll) - v.z * Math.sin(roll);
      let z1 = v.y * Math.sin(roll) + v.z * Math.cos(roll);
      
      // Pitch
      let x2 = x1 * Math.cos(pitch) + z1 * Math.sin(pitch);
      let y2 = y1;
      let z2 = -x1 * Math.sin(pitch) + z1 * Math.cos(pitch);
      
      // Yaw
      let x3 = x2 * Math.cos(yaw) - y2 * Math.sin(yaw);
      let y3 = x2 * Math.sin(yaw) + y2 * Math.cos(yaw);
      let z3 = z2;
      
      // Orthographic/Perspective Projection
      // Move camera away by 100 units
      const depth = z3 + 120;
      const px = cx + (x3 * d) / depth;
      const py = cy + (y3 * d) / depth;
      
      projected.push({ x: px, y: py });
    });
    
    // Render lines (Wireframe)
    ctx.strokeStyle = state.telemetryActive ? 'rgba(0, 240, 255, 0.65)' : 'rgba(0, 240, 255, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.shadowBlur = state.telemetryActive ? 6 : 0;
    ctx.shadowColor = '#00f0ff';
    
    this.edges.forEach(edge => {
      const p1 = projected[edge[0]];
      const p2 = projected[edge[1]];
      
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
    });
    ctx.shadowBlur = 0;
    
    // Nodes dots
    ctx.fillStyle = '#ffaa00';
    ctx.beginPath();
    projected.forEach(p => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2, 0, 2 * Math.PI);
      ctx.fill();
    });
    
    // Digital telemetry dashboard labels (Overlay text HUD elements inside the canvas)
    ctx.font = '8px "Share Tech Mono"';
    ctx.fillStyle = 'rgba(0, 240, 255, 0.5)';
    ctx.textAlign = 'left';
    ctx.fillText(`CAM R-LOCK: OK`, 15, h - 35);
    ctx.fillText(`SATLINK S-D: 0.12s`, 15, h - 25);
    ctx.fillText(`AZIMUTH: ${Math.floor(state.telemetry.yaw)}°`, 15, h - 15);
    
    ctx.textAlign = 'right';
    ctx.fillText(`FPS: 60`, w - 15, h - 35);
    ctx.fillText(`FRAME TIMEOUT: 0`, w - 15, h - 25);
    ctx.fillText(`DATA FREQ: 1Hz`, w - 15, h - 15);
    
    // Simulated radar compass dial inside camera
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.1)';
    ctx.beginPath();
    ctx.arc(cx, cy, 65, 0, 2 * Math.PI);
    ctx.stroke();
    
    // Static overlay glitch bars if offline
    if (!state.telemetryActive && Math.random() > 0.85) {
      ctx.fillStyle = 'rgba(0, 240, 255, 0.1)';
      ctx.fillRect(0, Math.random() * h, w, Math.random() * 15);
    }
  }
}

let videoFeedSim;
function initVideo() {
  videoFeedSim = new VideoFeedSimulator('canvas-video-feed');
}

// --- Live Telemetry Data Simulator ---
function generateTelemetryData() {
  state.simulationTick++;
  state.packetCount++;
  
  // Base constants and profiles based on Phase
  let altChange = 0;
  
  // Random small fluctuations (sensor noise)
  const tempNoise = (Math.random() - 0.5) * 0.15;
  const pressNoise = Math.floor((Math.random() - 0.5) * 6);
  const voltNoise = (Math.random() - 0.5) * 0.015;
  const gpsNoise = (Math.random() - 0.5) * 0.00002;
  const rssiNoise = Math.floor((Math.random() - 0.5) * 3);
  
  // Phase Transitions & Telemetry Profiles
  if (state.flightPhase === "PRE-LAUNCH") {
    state.telemetry.altitude = 120.0; // Sea baseline + launch pad
    state.telemetry.speed = 0.0;
    state.telemetry.temperature = 28.5 + tempNoise;
    state.telemetry.pressure = 101325 + pressNoise;
    state.telemetry.roll = (Math.random() - 0.5) * 1.5;
    state.telemetry.pitch = (Math.random() - 0.5) * 1.5;
    state.telemetry.yaw = 125.0 + (Math.random() - 0.5) * 0.5;
    
    // Auto launch after 5 ticks of pre-launch
    if (state.simulationTick === 6) {
      state.flightPhase = "ASCENT";
      logToConsole("[INFO] ROCKET IGNITION DETECTED. ASCENT LAUNCHED.", "info");
      playBeep(600, 0.3);
    }
  }
  
  else if (state.flightPhase === "ASCENT") {
    // Climb at around 22 m/s
    state.telemetry.speed = 22.0 + (Math.random() - 0.5) * 1.0;
    altChange = state.telemetry.speed;
    state.telemetry.altitude += altChange;
    
    // Temperature drops with altitude (realistic environmental lapse rate)
    state.telemetry.temperature = 28.5 - state.telemetry.altitude * 0.015 + tempNoise;
    
    // Barometric pressure decreases realistically
    state.telemetry.pressure = Math.round(101325 * Math.pow(1 - 2.25577e-5 * state.telemetry.altitude, 5.25588)) + pressNoise;
    
    // GPS coordinates update slightly (simulating drift)
    state.telemetry.latitude = LAUNCH_SITE.lat + state.simulationTick * 0.00003 + gpsNoise;
    state.telemetry.longitude = LAUNCH_SITE.lng + state.simulationTick * 0.00004 + gpsNoise;
    
    // Smooth orient animations
    state.telemetry.roll = 4.0 + Math.sin(state.simulationTick * 0.5) * 1.0;
    state.telemetry.pitch = 8.0 + Math.cos(state.simulationTick * 0.5) * 1.5;
    state.telemetry.yaw = (125.0 + state.simulationTick * 1.5) % 360;
    
    // Check for apogee peak altitude of ~500m
    if (state.telemetry.altitude >= 500.0) {
      state.telemetry.altitude = 500.0;
      state.telemetry.speed = 0.0;
      logToConsole("[INFO] APOGEE REACHED (~500m). AUTO-SEPARATION ENGAGED.", "info");
      triggerSeparation();
    }
  }
  
  else if (state.flightPhase === "DESCENT") {
    // Falling slowly at ~6 m/s
    state.telemetry.speed = 6.0 + (Math.random() - 0.5) * 0.4;
    altChange = -state.telemetry.speed;
    state.telemetry.altitude += altChange;
    
    state.telemetry.temperature = 28.5 - state.telemetry.altitude * 0.015 + tempNoise;
    state.telemetry.pressure = Math.round(101325 * Math.pow(1 - 2.25577e-5 * state.telemetry.altitude, 5.25588)) + pressNoise;
    
    // GPS drift
    state.telemetry.latitude = LAUNCH_SITE.lat + state.simulationTick * 0.00003 + gpsNoise;
    state.telemetry.longitude = LAUNCH_SITE.lng + state.simulationTick * 0.00004 + gpsNoise;
    
    // Tumbling orientation (spinning and oscillating)
    state.telemetry.roll = Math.sin(state.simulationTick * 0.8) * 35.0;
    state.telemetry.pitch = Math.cos(state.simulationTick * 0.6) * 25.0;
    state.telemetry.yaw = (state.telemetry.yaw + 12.0) % 360;
    
    // Auto deploy chute below 250m
    if (state.telemetry.altitude <= 250.0) {
      triggerParachute();
    }
  }
  
  else if (state.flightPhase === "PARACHUTE") {
    // Slowly drifting down even slower at ~1.8 m/s
    state.telemetry.speed = 1.8 + (Math.random() - 0.5) * 0.15;
    altChange = -state.telemetry.speed;
    state.telemetry.altitude += altChange;
    
    state.telemetry.temperature = 28.5 - state.telemetry.altitude * 0.015 + tempNoise;
    state.telemetry.pressure = Math.round(101325 * Math.pow(1 - 2.25577e-5 * state.telemetry.altitude, 5.25588)) + pressNoise;
    
    // GPS drift
    state.telemetry.latitude = LAUNCH_SITE.lat + state.simulationTick * 0.00003 + gpsNoise;
    state.telemetry.longitude = LAUNCH_SITE.lng + state.simulationTick * 0.00004 + gpsNoise;
    
    // Stabilized gentle swaying
    state.telemetry.roll = Math.sin(state.simulationTick * 0.3) * 6.0;
    state.telemetry.pitch = Math.cos(state.simulationTick * 0.3) * 4.0;
    state.telemetry.yaw = (state.telemetry.yaw + 1.8) % 360;
    
    // Landing touchdown trigger
    if (state.telemetry.altitude <= 0.0) {
      state.telemetry.altitude = 0.0;
      state.telemetry.speed = 0.0;
      state.flightPhase = "LANDED";
      logToConsole("[INFO] TOUCHDOWN CONFIRMED. CAN-SAT LANDED AT LZ.", "info");
      playBeep(880, 0.5);
    }
  }
  
  else if (state.flightPhase === "LANDED") {
    state.telemetry.altitude = 0.0;
    state.telemetry.speed = 0.0;
    state.telemetry.roll = 85.0; // flat
    state.telemetry.pitch = 4.0;
    // static
  }
  
  // Power drain simulation
  state.telemetry.battery = Math.max(0, 100 - (state.simulationTick * 0.018)).toFixed(1);
  state.telemetry.voltage = Math.max(0.0, 5.08 - (state.simulationTick * 0.0005) + voltNoise);
  
  // Signal strength vs distance from ground
  const distance = Math.max(10, state.telemetry.altitude);
  state.telemetry.rssi = Math.min(-30, Math.floor(-30 - (distance * 0.09) + rssiNoise));
  
  // Glitch errors injection occasionally
  if (state.simulationTick % 28 === 0 && state.simulationTick > 0 && state.flightPhase !== "LANDED") {
    const errorCodes = ["0024", "0108", "0256"];
    state.errorCode = errorCodes[Math.floor(Math.random() * errorCodes.length)];
    state.missionHealth = 94.2;
    logToConsole(`[ERROR] HEALTH MONITOR DETECTED WARN CODE ${state.errorCode}: RX BUFFER SPIKE`, "error");
    elements.errorCode.className = "val font-mono danger-text";
    elements.missionHealth.className = "val font-mono danger-text";
    playBeep(320, 0.2);
  } else if (state.simulationTick % 32 === 15) {
    state.errorCode = "0000";
    state.missionHealth = 100.0;
    elements.errorCode.className = "val font-mono success-text";
    elements.missionHealth.className = "val font-mono info-text";
  }
  
  // Max-Min calculations
  if (state.telemetry.altitude > state.telemetry.maxAltitude) {
    state.telemetry.maxAltitude = state.telemetry.altitude;
  }
  if (state.telemetry.temperature > state.telemetry.maxTemperature) {
    state.telemetry.maxTemperature = state.telemetry.temperature;
  }
  if (state.telemetry.pressure < state.telemetry.minPressure) {
    state.telemetry.minPressure = state.telemetry.pressure;
  }
  if (state.telemetry.speed > state.telemetry.maxSpeed) {
    state.telemetry.maxSpeed = state.telemetry.speed;
  }
  
  // History accumulation
  const currentPacket = {
    packet: state.packetCount,
    met: elements.metTimer.textContent,
    phase: state.flightPhase,
    altitude: state.telemetry.altitude,
    temperature: state.telemetry.temperature,
    pressure: state.telemetry.pressure,
    battery: state.telemetry.battery,
    voltage: state.telemetry.voltage,
    lat: state.telemetry.latitude,
    lng: state.telemetry.longitude,
    speed: state.telemetry.speed,
    rssi: state.telemetry.rssi,
    roll: state.telemetry.roll,
    pitch: state.telemetry.pitch,
    yaw: state.telemetry.yaw
  };
  state.history.push(currentPacket);
  
  // Update Live Charts
  altChart.addData(state.packetCount, state.telemetry.altitude);
  tempChart.addData(state.packetCount, state.telemetry.temperature);
  pressChart.addData(state.packetCount, state.telemetry.pressure);
  
  // UI refresh
  updateUIElements(altChange, tempNoise, pressNoise);
  
  // Decoded payload log
  const logStr = `PKT: ${state.packetCount} | ALT: ${state.telemetry.altitude.toFixed(1)}m | TEMP: ${state.telemetry.temperature.toFixed(1)}°C | PRESS: ${state.telemetry.pressure.toFixed(0)}Pa | VEL: ${state.telemetry.speed.toFixed(1)}m/s | BAT: ${state.telemetry.battery}% | LAT: ${state.telemetry.latitude.toFixed(5)}°N | LNG: ${state.telemetry.longitude.toFixed(5)}°E | RSSI: ${state.telemetry.rssi}dBm`;
  logToConsole(logStr, 'data');
  
  // Satellite ping delay update
  const randomDelay = Math.floor(25 + Math.random() * 45);
  elements.pingTimer.textContent = `${randomDelay}ms`;
  elements.pingIndicator.className = "ping-indicator glow-green";
  setTimeout(() => {
    elements.pingIndicator.className = "ping-indicator";
  }, 150);
  
  playBeep(1500, 0.02, 'sine', 0.03);
}

// --- Dynamic Trends Indicator UI Refreshes ---
function updateUIElements(altChange, tempNoise, pressNoise) {
  // Altitude
  elements.valAltitude.textContent = state.telemetry.altitude.toFixed(2);
  elements.maxAltitude.textContent = state.telemetry.maxAltitude.toFixed(1);
  elements.mapOverlayAlt.textContent = `${state.telemetry.altitude.toFixed(1)}m`;
  
  if (state.flightPhase === "ASCENT") {
    elements.trendAltitude.textContent = `⬈ +${state.telemetry.speed.toFixed(1)}m/s`;
    elements.trendAltitude.className = "card-trend upward";
  } else if (state.flightPhase === "DESCENT" || state.flightPhase === "PARACHUTE") {
    elements.trendAltitude.textContent = `⬊ -${state.telemetry.speed.toFixed(1)}m/s`;
    elements.trendAltitude.className = "card-trend downward";
  } else {
    elements.trendAltitude.textContent = `➞ 0.0m/s`;
    elements.trendAltitude.className = "card-trend steady";
  }
  
  // Temp
  elements.valTemp.textContent = state.telemetry.temperature.toFixed(1);
  elements.maxTemp.textContent = state.telemetry.maxTemperature.toFixed(1);
  if (state.flightPhase === "ASCENT") {
    elements.trendTemp.textContent = `⬊ Cooling`;
    elements.trendTemp.className = "card-trend downward";
  } else if (state.flightPhase === "DESCENT" || state.flightPhase === "PARACHUTE") {
    elements.trendTemp.textContent = `⬈ Warming`;
    elements.trendTemp.className = "card-trend upward";
  } else {
    elements.trendTemp.textContent = `➞ Steady`;
    elements.trendTemp.className = "card-trend steady";
  }
  
  // Pressure
  elements.valPressure.textContent = state.telemetry.pressure.toFixed(0);
  elements.minPressure.textContent = state.telemetry.minPressure.toFixed(0);
  if (state.flightPhase === "ASCENT") {
    elements.trendPressure.textContent = `⬊ Drop`;
    elements.trendPressure.className = "card-trend downward";
  } else if (state.flightPhase === "DESCENT" || state.flightPhase === "PARACHUTE") {
    elements.trendPressure.textContent = `⬈ Rise`;
    elements.trendPressure.className = "card-trend upward";
  } else {
    elements.trendPressure.textContent = `➞ Steady`;
    elements.trendPressure.className = "card-trend steady";
  }
  
  // Battery
  elements.valBattery.textContent = state.telemetry.battery;
  elements.batteryFill.style.width = `${state.telemetry.battery}%`;
  
  // Voltage
  elements.valVoltage.textContent = state.telemetry.voltage.toFixed(2);
  elements.videoHudVolt.textContent = `${state.telemetry.voltage.toFixed(1)}V`;
  
  // GPS Lat/Long
  elements.valLat.textContent = state.telemetry.latitude.toFixed(4);
  elements.valLong.textContent = state.telemetry.longitude.toFixed(4);
  elements.mapOverlayLat.textContent = state.telemetry.latitude.toFixed(5);
  elements.mapOverlayLng.textContent = state.telemetry.longitude.toFixed(5);
  
  // Speed
  elements.valSpeed.textContent = state.telemetry.speed.toFixed(1);
  elements.maxSpeed.textContent = state.telemetry.maxSpeed.toFixed(1);
  if (state.flightPhase === "ASCENT" || state.flightPhase === "DESCENT" || state.flightPhase === "PARACHUTE") {
    elements.trendSpeed.textContent = `⬈ Active`;
    elements.trendSpeed.className = "card-trend upward";
  } else {
    elements.trendSpeed.textContent = `➞ 0.0`;
    elements.trendSpeed.className = "card-trend steady";
  }
  
  // Packet Counter cards
  elements.valPacket.textContent = state.packetCount;
  elements.packetCounter.textContent = state.packetCount;
  
  // RSSI
  elements.valRssi.textContent = state.telemetry.rssi;
  let rssiMsg = "EXCELLENT";
  if (state.telemetry.rssi < -75) {
    rssiMsg = "WEAK LINK";
  } else if (state.telemetry.rssi < -60) {
    rssiMsg = "GOOD";
  }
  elements.rssiQuality.textContent = rssiMsg;
  
  // Flight orientation panel numericals
  elements.valRoll.textContent = `${state.telemetry.roll.toFixed(1)}°`;
  elements.valPitch.textContent = `${state.telemetry.pitch.toFixed(1)}°`;
  elements.valYaw.textContent = `${state.telemetry.yaw.toFixed(1)}°`;
  
  // Mission Status bar
  elements.flightPhase.textContent = state.flightPhase;
  elements.errorCode.textContent = state.errorCode;
  elements.missionHealth.textContent = `${state.missionHealth.toFixed(1)}%`;
}

// --- Action Command Handlers ---

// Stage Separation
function triggerSeparation() {
  if (state.manualSeparationTriggered) return;
  state.manualSeparationTriggered = true;
  state.flightPhase = "DESCENT";
  
  logToConsole("[CMD] COMMAND ID 0x12: MANUAL SEPARATION DETECTED", "command");
  logToConsole("[ACK] TELEMETRY RECEIVED: CYLINDER STAGE SEPARATION CONFIRMED", "info");
  
  elements.commandStatus.textContent = "SEPARATED";
  elements.commandStatus.className = "status-val font-mono success-text";
  
  // Disable button
  elements.btnSeparation.disabled = true;
  // Enable Parachute deployment
  elements.btnParachute.disabled = false;
  
  playBeep(980, 0.4, 'sawtooth');
}

// Emergency Parachute
function triggerParachute() {
  if (state.parachuteDeployed) return;
  state.parachuteDeployed = true;
  state.flightPhase = "PARACHUTE";
  
  logToConsole("[CMD] COMMAND ID 0x34: EMERGENCY PARACHUTE ACTIVATION SENT", "command");
  logToConsole("[ACK] TELEMETRY RECEIVED: PARACHUTE DEPLOY SUCCESSFUL", "info");
  
  elements.commandStatus.textContent = "CHUTE DEPLOYED";
  elements.commandStatus.className = "status-val font-mono success-text";
  
  // Disable button
  elements.btnParachute.disabled = true;
  
  playBeep(1100, 0.5, 'square');
}

// Redundant Activation
function triggerRedundant() {
  if (state.redundantActivated) return;
  state.redundantActivated = true;
  
  logToConsole("[CMD] COMMAND ID 0x56: REDUNDANT TRANSMITTER ENGAGED", "command");
  logToConsole("[ACK] TELEMETRY RECEIVED: SYSTEM B-LINK STABILIZED", "info");
  
  elements.commandStatus.textContent = "SYS B-LINK ON";
  elements.commandStatus.className = "status-val font-mono info-text";
  
  state.missionHealth = 100.0;
  state.errorCode = "0000";
  elements.errorCode.className = "val font-mono success-text";
  elements.missionHealth.className = "val font-mono info-text";
  
  elements.btnRedundant.disabled = true;
  playBeep(1400, 0.2);
}

// --- Mission Control Actions ---

function startTelemetry() {
  if (state.telemetryActive) return;
  
  state.telemetryActive = true;
  state.isConnected = true;
  
  // Update state indicators to ONLINE
  elements.statusDot.className = "status-dot connected pulsing";
  elements.statusText.textContent = "ONLINE";
  elements.statusText.className = "status-text success-text";
  
  elements.btnStart.disabled = true;
  elements.btnStop.disabled = false;
  elements.btnSeparation.disabled = state.manualSeparationTriggered;
  elements.btnRedundant.disabled = state.redundantActivated;
  
  // If separation was not already done, allow manual separation on ascent
  if (state.flightPhase === "ASCENT" && !state.manualSeparationTriggered) {
    elements.btnSeparation.disabled = false;
  }
  // If descent is ongoing and parachute not deployed, allow parachute button
  if (state.flightPhase === "DESCENT" && !state.parachuteDeployed) {
    elements.btnParachute.disabled = false;
  }
  
  // Set MET baseline timer if new simulation start
  if (!state.startTime) {
    state.startTime = Date.now() - (state.elapsedTime || 0);
  } else {
    // resume offset
    state.startTime = Date.now() - state.elapsedTime;
  }
  
  logToConsole("[SYSTEM] UP-LINK TO CANSAT-1 INITIATED. COMMENCING DECODE.", "info");
  
  // Toggle camera static overlay speed
  elements.videoNoiseElement.style.opacity = "0.02";
  
  // Start simulation tick interval
  telemetryInterval = setInterval(generateTelemetryData, 1000);
  
  playBeep(1000, 0.15);
}

function stopTelemetry() {
  if (!state.telemetryActive) return;
  
  state.telemetryActive = false;
  
  // Save elapsedTime offset
  state.elapsedTime = Date.now() - state.startTime;
  
  // Update indicators back to OFFLINE
  elements.statusDot.className = "status-dot pulsing";
  elements.statusText.textContent = "OFFLINE";
  elements.statusText.className = "status-text";
  
  elements.btnStart.disabled = false;
  elements.btnStop.disabled = true;
  elements.btnSeparation.disabled = true;
  elements.btnParachute.disabled = true;
  elements.btnRedundant.disabled = true;
  
  logToConsole("[SYSTEM] DOWN-LINK SUSPENDED BY GROUND STATION COMMAND.", "warning");
  
  // Noise overlay goes up
  elements.videoNoiseElement.style.opacity = "0.08";
  
  // Clear intervals
  clearInterval(telemetryInterval);
  
  playBeep(400, 0.25);
}

function syncTime() {
  const now = new Date();
  const hours = String(now.getUTCHours()).padStart(2, '0');
  const minutes = String(now.getUTCMinutes()).padStart(2, '0');
  const seconds = String(now.getUTCSeconds()).padStart(2, '0');
  elements.utcClock.textContent = `${hours}:${minutes}:${seconds}`;
  logToConsole("[SYSTEM] UTC CLOCK SYNCHRONIZED TO CURRENT SYSTEM TIME.", "info");
  playBeep(1200, 0.05);
}

function resetPackets() {
  state.packetCount = 0;
  elements.packetCounter.textContent = "0";
  elements.valPacket.textContent = "0";
  logToConsole("[SYSTEM] TELEMETRY PACKET COUNTER RESET TO ZERO.", "warning");
  playBeep(600, 0.2);
}

// --- CSV Exporter ---
function exportCSV() {
  if (state.history.length === 0) {
    alert("No telemetry records in history to export. Please run telemetry stream first.");
    return;
  }
  
  logToConsole("[SYSTEM] COMPILING DATA PACKETS INTO SERIALIZED CSV FORMAT...", "info");
  
  const headers = [
    "Packet Count", "Mission Elapsed Time", "Flight Phase", 
    "Altitude(m)", "Temp(C)", "Baro Pressure(Pa)", "Battery(%)", 
    "Voltage(V)", "GPS Latitude(N)", "GPS Longitude(E)", "Descent Speed(m/s)", 
    "RSSI(dBm)", "Roll(deg)", "Pitch(deg)", "Yaw(deg)"
  ];
  
  const rows = state.history.map(p => [
    p.packet, p.met, p.phase, 
    p.altitude.toFixed(2), p.temperature.toFixed(2), p.pressure.toFixed(0), 
    p.battery, p.voltage.toFixed(2), p.lat.toFixed(6), p.lng.toFixed(6), 
    p.speed.toFixed(2), p.rssi, p.roll.toFixed(1), p.pitch.toFixed(1), p.yaw.toFixed(1)
  ]);
  
  let csvContent = "data:text/csv;charset=utf-8,";
  csvContent += headers.join(",") + "\n";
  rows.forEach(r => {
    csvContent += r.join(",") + "\n";
  });
  
  const encodedUri = encodeURI(csvContent);
  const downloadLink = document.createElement("a");
  downloadLink.setAttribute("href", encodedUri);
  
  const timestamp = new Date().toISOString().substring(0, 19).replace(/:/g, "-");
  downloadLink.setAttribute("download", `cansat_telemetry_${timestamp}.csv`);
  document.body.appendChild(downloadLink);
  
  downloadLink.click();
  document.body.removeChild(downloadLink);
  
  logToConsole("[SYSTEM] TELEMETRY EXPORT CSV READY. DOWNLOAD INITIATED.", "info");
  playBeep(900, 0.1);
}

// --- Graph Image Exporter (Downloads Snapshot of Altitude Profile Chart Canvas) ---
function exportGraph() {
  const charts = [
    { id: 'chart-altitude', filename: 'altitude_profile' },
    { id: 'chart-temperature', filename: 'temperature_profile' },
    { id: 'chart-pressure', filename: 'barometric_pressure_profile' }
  ];
  
  logToConsole("[SYSTEM] EXPORTING ALL TELEMETRY GRAPH PROFILE IMAGES...", "info");
  
  charts.forEach(chartInfo => {
    const canvas = document.getElementById(chartInfo.id);
    if (!canvas) return;
    
    try {
      const dataUrl = canvas.toDataURL("image/png");
      const downloadLink = document.createElement("a");
      downloadLink.setAttribute("href", dataUrl);
      
      const timestamp = new Date().toISOString().substring(0, 19).replace(/:/g, "-");
      downloadLink.setAttribute("download", `${chartInfo.filename}_${timestamp}.png`);
      document.body.appendChild(downloadLink);
      
      downloadLink.click();
      document.body.removeChild(downloadLink);
    } catch (e) {
      console.error(`Failed to export ${chartInfo.id}`, e);
    }
  });
  
  logToConsole("[SYSTEM] GRAPH EXPORTS COMPLETED.", "info");
  playBeep(900, 0.1);
}

// --- Attach Event Listeners ---
function bindEvents() {
  elements.btnStart.addEventListener('click', () => { startTelemetry(); playBeep(800, 0.1); });
  elements.btnStop.addEventListener('click', () => { stopTelemetry(); playBeep(400, 0.1); });
  elements.btnSync.addEventListener('click', () => { syncTime(); });
  elements.btnReset.addEventListener('click', () => { resetPackets(); });
  elements.btnExportCsv.addEventListener('click', () => { exportCSV(); });
  elements.btnExportGraph.addEventListener('click', () => { exportGraph(); });
  
  elements.btnSeparation.addEventListener('click', () => { triggerSeparation(); });
  elements.btnParachute.addEventListener('click', () => { triggerParachute(); });
  elements.btnRedundant.addEventListener('click', () => { triggerRedundant(); });
}

// --- Application Loop / Initialization ---
window.addEventListener('DOMContentLoaded', () => {
  logToConsole("[SYSTEM] GROUND CONTROL SOFTWARE BOOT LOAD COMPLETE.", "system");
  
  // Bind UI buttons
  bindEvents();
  
  // Setup clock tickers
  updateClocks();
  clockInterval = setInterval(updateClocks, 1000);
  
  // Setup Visual Canvas graphs and controls
  initCharts();
  initMap();
  initVideo();
  
  // Canvas animation loops (independent of telemetry generator)
  function animLoop() {
    renderHorizon();
    gpsMap.render();
    videoFeedSim.render();
    
    requestAnimationFrame(animLoop);
  }
  requestAnimationFrame(animLoop);
  
  // Welcome Sound Beep Seq
  setTimeout(() => playBeep(1000, 0.08), 300);
  setTimeout(() => playBeep(1200, 0.08), 420);
  setTimeout(() => playBeep(1400, 0.15), 540);

  // Trigger automated tests if query param is set
  runAutomatedTests();
});

// --- Automated Browser Testing Engine ---
function runAutomatedTests() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('test') !== 'true') return;
  
  logToConsole("[TEST] AUTOMATED TESTING PROTOCOL ACTIVATED", "info");
  
  setTimeout(() => {
    // 1. Start Telemetry
    logToConsole("[TEST] Triggering button: START TELEMETRY", "info");
    elements.btnStart.click();
    
    setTimeout(() => {
      // Verify active
      if (!state.telemetryActive) {
        window.onerror(new Error("Telemetry failed to activate on start click"), window.location.href, 0, 0);
        return;
      }
      
      // 2. Sync Time
      logToConsole("[TEST] Triggering button: SYNC TIME", "info");
      elements.btnSync.click();
      
      // 3. Manual Separation
      logToConsole("[TEST] Triggering button: MANUAL SEPARATION", "info");
      elements.btnSeparation.click();
      
      setTimeout(() => {
        // 4. Emergency Parachute
        logToConsole("[TEST] Triggering button: EMERGENCY PARACHUTE", "info");
        elements.btnParachute.click();
        
        // 5. Redundant Activate
        logToConsole("[TEST] Triggering button: REDUNDANT ACTIVATE", "info");
        elements.btnRedundant.click();
        
        // 6. Export CSV
        logToConsole("[TEST] Triggering button: EXPORT CSV", "info");
        elements.btnExportCsv.click();
        
        // 7. Export Graph
        logToConsole("[TEST] Triggering button: EXPORT GRAPH", "info");
        elements.btnExportGraph.click();
        
        setTimeout(() => {
          // 8. Stop Telemetry
          logToConsole("[TEST] Triggering button: STOP TELEMETRY", "info");
          elements.btnStop.click();
          
          if (state.telemetryActive) {
            window.onerror(new Error("Telemetry failed to deactivate on stop click"), window.location.href, 0, 0);
            return;
          }
          
          // 9. Reset Packets
          logToConsole("[TEST] Triggering button: RESET PACKETS", "info");
          elements.btnReset.click();
          
          logToConsole("[TEST] AUTOMATED MISSION SIMULATION COMPLETED", "info");
          fetch(`/log-success?msg=${encodeURIComponent("ALL_TESTS_PASSED")}`).catch(() => {});
        }, 1500);
        
      }, 3000);
    }, 4000);
  }, 2000);
}
