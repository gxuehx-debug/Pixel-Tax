// Native Yandex Maps JS API v2.1 Wrapper (Dark Mode + Geocoding + Routing)

export const DEFAULT_CENTER = [41.3111, 69.2797]; // Tashkent
export const TASHKENT_BOUNDS = [[41.12, 69.05], [41.48, 69.52]];

function ymapsReady() {
  return new Promise((resolve, reject) => {
    if (typeof window.ymaps === 'undefined') {
      return reject(new Error('Yandex Maps API not loaded'));
    }
    window.ymaps.ready(() => resolve(window.ymaps));
  });
}

export async function createDarkMap(containerId, center = DEFAULT_CENTER, zoom = 14) {
  const ymaps = await ymapsReady();
  const ymap = new ymaps.Map(
    containerId,
    {
      center,
      zoom,
      controls: []
    },
    {
      suppressMapOpenBlock: true,
      yandexMapDisablePoiInteractivity: true,
      restrictMapArea: TASHKENT_BOUNDS,
      minZoom: 10
    }
  );

  return {
    _ymap: ymap,
    onClick(cb) {
      ymap.events.add('click', (e) => {
        const coords = e.get('coords');
        if (coords) cb(coords[0], coords[1]);
      });
    },
    setView(lat, lng, z = 15) {
      ymap.setCenter([lat, lng], z, { duration: 250 });
    },
    fitBounds(coords) {
      if (!coords || coords.length < 2) return;
      let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      for (const [lat, lng] of coords) {
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
      }
      ymap.setBounds([[minLat, minLng], [maxLat, maxLng]], {
        checkZoomRange: true,
        zoomMargin: 45
      });
    },
    invalidateSize() {
      ymap.container.fitToViewport();
    },
    destroy() {
      ymap.destroy();
    },
    addPin(lat, lng, html, zIndex = 100) {
      const layout = ymaps.templateLayoutFactory.createClass(html);
      const placemark = new ymaps.Placemark(
        [lat, lng],
        {},
        {
          iconLayout: layout,
          iconShape: { type: 'Circle', coordinates: [0, 0], radius: 22 },
          zIndex
        }
      );
      ymap.geoObjects.add(placemark);
      return {
        setLatLng(newLat, newLng) {
          placemark.geometry.setCoordinates([newLat, newLng]);
        },
        getLatLng() {
          const c = placemark.geometry.getCoordinates();
          return { lat: c[0], lng: c[1] };
        },
        remove() {
          ymap.geoObjects.remove(placemark);
        }
      };
    },
    addPolyline(coords, color = '#FCE000', weight = 5) {
      const poly = new ymaps.Polyline(
        coords,
        {},
        {
          strokeColor: color,
          strokeWidth: weight,
          strokeOpacity: 0.92
        }
      );
      ymap.geoObjects.add(poly);
      return {
        remove() {
          ymap.geoObjects.remove(poly);
        }
      };
    }
  };
}

export function userPulseHtml() {
  return `<div style="
    width: 22px; height: 22px; margin: -11px 0 0 -11px;
    border-radius: 50%; background: #3b82f6; border: 3px solid #ffffff;
    box-shadow: 0 0 0 8px rgba(59, 130, 246, 0.35), 0 4px 12px rgba(0,0,0,0.6);
  "></div>`;
}

export function markerPinHtml(emoji, bgColor = '#FCE000', borderColor = '#000') {
  return `<div style="
    width: 36px; height: 36px; margin: -18px 0 0 -18px;
    border-radius: 50%; background: ${bgColor}; border: 3px solid ${borderColor};
    display: flex; align-items: center; justify-content: center;
    font-size: 18px; box-shadow: 0 4px 14px rgba(0,0,0,0.6);
  ">${emoji}</div>`;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function fetchRoute(fromLat, fromLng, toLat, toLng) {
  try {
    const ymaps = await ymapsReady();
    const route = await ymaps.route([[fromLat, fromLng], [toLat, toLng]], { mapStateAutoApply: false });
    const paths = route.getPaths();
    const coords = [];
    paths.each((path) => {
      path.getSegments().forEach((seg) => {
        seg.getCoordinates().forEach((pt) => coords.push(pt));
      });
    });
    if (coords.length > 0) {
      return {
        coords,
        distanceKm: +(route.getLength() / 1000).toFixed(1),
        durationMin: Math.max(2, Math.round(route.getTime() / 60))
      };
    }
  } catch (e) {
    // Fallback to OSRM
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}?overview=full&geometries=geojson`;
    const res = await fetch(url);
    const data = await res.json();
    if (data.routes && data.routes.length > 0) {
      const r = data.routes[0];
      return {
        coords: r.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
        distanceKm: +(r.distance / 1000).toFixed(1),
        durationMin: Math.max(2, Math.round(r.duration / 60))
      };
    }
  } catch (e) {}

  const dist = haversineKm(fromLat, fromLng, toLat, toLng);
  return {
    coords: [[fromLat, fromLng], [toLat, toLng]],
    distanceKm: +Math.max(0.5, dist * 1.25).toFixed(1),
    durationMin: Math.max(3, Math.round(dist * 2.5))
  };
}

export async function reverseGeocode(lat, lng) {
  try {
    const ymaps = await ymapsReady();
    const res = await ymaps.geocode([lat, lng], { results: 1 });
    const first = res.geoObjects.get(0);
    if (first) {
      const name =
        (first.getAddressLine && first.getAddressLine()) ||
        first.properties.get('text') ||
        first.properties.get('name') ||
        first.properties.get('description');
      if (name) return name;
    }
  } catch (e) {}

  // Fallback to free Nominatim so real street/place name is always shown instead of raw coordinates
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`;
    const res = await fetch(url, { headers: { 'Accept-Language': 'uz,ru,en' } });
    const data = await res.json();
    if (data && data.address) {
      const road = data.address.road || data.address.pedestrian || data.address.neighbourhood || data.address.suburb || '';
      const house = data.address.house_number || '';
      const city = data.address.city || data.address.town || data.address.county || '';
      const label = [road, house].filter(Boolean).join(', ') || city || data.display_name?.split(',').slice(0, 2).join(', ');
      if (label) return label;
    }
    if (data && data.display_name) {
      return data.display_name.split(',').slice(0, 2).join(', ');
    }
  } catch (e) {}

  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
}

export async function searchAddress(query) {
  const cleanQ = query.trim();
  const tashkentQ = /toshkent|ташкент|tashkent/i.test(cleanQ) ? cleanQ : `Toshkent, ${cleanQ}`;

  try {
    const ymaps = await ymapsReady();
    const res = await ymaps.geocode(tashkentQ, {
      results: 5,
      boundedBy: TASHKENT_BOUNDS,
      strictBounds: true
    });
    const list = [];
    res.geoObjects.each((obj) => {
      const c = obj.geometry.getCoordinates();
      // Ensure coordinate is strictly inside Tashkent bounds
      if (c[0] >= 41.12 && c[0] <= 41.48 && c[1] >= 69.05 && c[1] <= 69.52) {
        const label =
          (obj.getAddressLine && obj.getAddressLine()) ||
          obj.properties.get('text') ||
          obj.properties.get('name') ||
          cleanQ;
        list.push({ lat: c[0], lon: c[1], name: label });
      }
    });
    if (list.length > 0) return list;
  } catch (e) {}

  try {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(tashkentQ)}&viewbox=69.05,41.48,69.52,41.12&bounded=1&countrycodes=uz&limit=5`;
    const res = await fetch(url, { headers: { 'Accept-Language': 'uz,ru,en' } });
    const data = await res.json();
    return (data || []).map((item) => ({
      lat: parseFloat(item.lat),
      lon: parseFloat(item.lon),
      name: item.display_name.split(',').slice(0, 3).join(', ')
    }));
  } catch (e) {
    return [];
  }
}
