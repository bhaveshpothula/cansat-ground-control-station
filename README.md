# CanSat Ground Control Station (GCS)

A browser-based mission dashboard for monitoring, visualizing and controlling a CanSat (can-sized satellite) mission in real time. Built during my **Summer Internship at India Space Lab** (June–July 2026).

**Live demo:** https://bhaveshpothula.github.io/cansat-ground-control-station/

![Dashboard](screenshots/dashboard-1.png)

## Features

- **Live telemetry (10+ channels):** altitude, temperature, atmospheric pressure, battery / bus voltage, GPS coordinates, descent velocity, RSSI signal strength, packet counter and flight attitude
- **Visualizations:** real-time altitude, temperature and pressure graphs, flight attitude indicator, compass, GPS radar and interactive gauges (HTML Canvas)
- **Mission control:** start / stop telemetry, reset packet counter, synchronize mission time
- **Data export:** download telemetry as CSV and save graphs for post-flight analysis
- **Responsive UI:** aerospace-inspired dark theme that works across screen sizes

## Tech Stack

HTML5 · CSS3 · JavaScript (ES6) · HTML Canvas · No frameworks or build step

## Run Locally

```bash
git clone https://github.com/bhaveshpothula/cansat-ground-control-station.git
cd cansat-ground-control-station
open index.html        # or: python3 -m http.server 8000
```

> Telemetry is currently simulated in `app.js`. The modular design allows a real serial / LoRa data source to be plugged in.

## Project Structure

```
index.html        Dashboard layout
style.css         Theme, grid layout and animations
app.js            Telemetry simulation, charts, gauges, controls and export
docs/             Project report (PDF)
screenshots/      Dashboard screenshots
```

## Future Scope

Real CanSat hardware integration (serial / LoRa), cloud logging, ML-based telemetry anomaly detection and 3D flight visualization.

## Author

**Bhavesh Pothula**, B.Tech CSE, SRM Institute of Science and Technology
[LinkedIn](https://www.linkedin.com/in/bhaveshpothula-2b04b0254) · [GitHub](https://github.com/bhaveshpothula)
