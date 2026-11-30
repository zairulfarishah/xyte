import { memo, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { MapContainer, TileLayer, Marker, Popup, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'

// Dashboard "Sites this week" map. Its own lazy chunk so leaflet loads after the dashboard
// is on screen, and memo'd so it only redraws when the pins change.
// pins: [{ id, name, pos: [lat, lng], isToday, text }]

const PIN_SVG = '<svg width="26" height="34" viewBox="0 0 26 34"><path d="M13 33s11-10.5 11-19.5A11 11 0 0 0 2 13.5C2 22.5 13 33 13 33z" fill="#f07c1e" stroke="#fff" stroke-width="2"/><circle cx="13" cy="13" r="4.5" fill="#fff"/></svg>'
const PIN = L.divIcon({ html: PIN_SVG, className: 'dh-pin', iconSize: [26, 34], iconAnchor: [13, 33], popupAnchor: [0, -30] })
const PIN_TODAY = L.divIcon({ html: '<span class="dh-pin-now"></span>', className: 'dh-pin', iconSize: [22, 22], iconAnchor: [11, 11], popupAnchor: [0, -12] })

// Fit the map to the pins once they are known
function FitPins({ points }) {
  const map = useMap()
  const key = points.map(p => p.join(',')).join('|')
  useEffect(() => {
    if (!points.length) return
    if (points.length === 1) map.setView(points[0], 12)
    else map.fitBounds(points, { padding: [36, 36], maxZoom: 13 })
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps -- refit only when the pins change
  return null
}

function DashMap({ pins }) {
  const navigate = useNavigate()
  return (
    <MapContainer center={[3.1, 101.62]} zoom={10} scrollWheelZoom={false} style={{ position: 'absolute', inset: 0 }}>
      <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" attribution="Esri" maxZoom={18} />
      <FitPins points={pins.map(p => p.pos)} />
      {pins.map(p => (
        <Marker key={p.id} position={p.pos} icon={p.isToday ? PIN_TODAY : PIN} zIndexOffset={p.isToday ? 500 : 0}>
          <Popup closeButton={false}>
            <button className="dh-pop" onClick={() => navigate(`/sites/${p.id}`)}>
              <b>{p.name}</b>
              <span>{p.text}</span>
            </button>
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  )
}

export default memo(DashMap)
