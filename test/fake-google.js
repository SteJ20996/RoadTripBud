// Minimal stand-in for the Google Maps JavaScript API. Records what the app draws.
// It proves the app's own logic, not that the real API accepts every call.
(() => {
  const all = window.__g = { lines: new Set(), polys: new Set(), maps: [] };
  class LatLng { constructor(o) { this.o = o; } lat() { return this.o.lat; } lng() { return this.o.lng; } }
  class Evented { constructor() { this.h = {}; } addListener(n, f) { (this.h[n] ||= []).push(f); } fire(n, e) { (this.h[n] || []).forEach(f => f(e)); } }
  class Map extends Evented {
    constructor(el, o) { super(); this.el = el; this.opts = { ...o }; this.c = o.center; this.z = o.zoom; this.overlays = []; all.maps.push(this); }
    setOptions(o) { Object.assign(this.opts, o); }
    getZoom() { return this.z; }
    getCenter() { return new LatLng(this.c); }
    getBounds() { const s = 256 * 2 ** this.z / 360, { lat, lng } = this.c; return { contains: p => Math.abs((p.lng - lng + 540) % 360 - 180) * s <= 500 && Math.abs(p.lat - lat) * s <= 400 }; }
    moved() { this.overlays.forEach(o => o.draw()); this.fire('idle'); }
    setZoom(z) { this.z = z; this.fire('zoom_changed'); this.moved(); }
    setCenter(c) { this.c = c; this.moved(); }
    panTo(c) { this.setCenter(c); }
    fitBounds(b) { const m = k => b.p.reduce((s, x) => s + x[k], 0) / b.p.length; this.c = { lat: m('lat'), lng: m('lng') }; this.setZoom(5); }
  }
  class Shape extends Evented {
    constructor(o, set) { super(); this.o = { ...o }; this.set = set; set.add(this); }
    setOptions(o) { Object.assign(this.o, o); }
    setMap(m) { if (!m) this.set.delete(this); }
  }
  class OverlayView {
    static preventMapHitsFrom() {}
    setMap(m) { this.m = m; if (m) { m.overlays.push(this); this.onAdd(); this.draw(); } else this.onRemove(); }
    getPanes() { return { overlayMouseTarget: this.m.el }; }
    getProjection() { return { fromLatLngToDivPixel: l => { const s = 256 * 2 ** this.m.z / 360; return { x: 500 + (l.lng() - this.m.c.lng) * s, y: 400 - (l.lat() - this.m.c.lat) * s }; } }; }
  }
  window.google = { maps: {
    Map, LatLng, OverlayView,
    Polyline: class extends Shape { constructor(o) { super(o, all.lines); } },
    Polygon: class extends Shape { constructor(o) { super(o, all.polys); } },
    LatLngBounds: class { constructor() { this.p = []; } extend(x) { this.p.push(x); } },
    InfoWindow: class { setContent(c) { all.info = c; } setPosition() {} open() {} },
    ControlPosition: { RIGHT_CENTER: 1 }
  } };
  setTimeout(() => window.__sjrtGoogleReady(), 0);
})();
