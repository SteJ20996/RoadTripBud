// Pure trip logic: no DOM, no map engine. Loaded before app.js; tests load it on its own.
function createCore(DATA) {
  const { POIS, CITY_MICRO, HWY_CORRIDORS, REGION_PRESETS, WEEK_COLORS } = DATA;
  // The route may only be blue, indigo or violet. One palette entry in the data is magenta.
  const DAY_COLORS = DATA.DAY_COLORS.map(c => c === '#d946ef' ? '#7c3aed' : c);

  const ROAD_FACTOR = 1.24;   // straight line -> road distance
  const ROAD_MPH = 58;
  const FLIGHT_MPH = 480;
  const FLIGHT_OVERHEAD_H = 1.5;
  const FERRY_MPH = 20;
  const FERRY_OVERHEAD_H = 1;
  const SEA_PENALTY_MI = 400; // keeps an island's stops together instead of hopping back and forth

  // ---------------------------------------------------------------- regions
  const CONTINENTS = ['EU', 'EA', 'OC', 'SEA', 'MEA', 'SA'];
  function continentOf(p) {
    const prefix = p.state.split('-')[0];
    return p.state.includes('-') && CONTINENTS.includes(prefix) ? prefix : 'NA';
  }
  // 'US' | 'CA' | 'MX' | ISO 3166 code. State codes without a dash are US states.
  function countryOf(p) {
    if (!p.state.includes('-')) return 'US';
    const [prefix, code] = p.state.split('-');
    if (prefix === 'CA' || prefix === 'MX') return prefix;
    return code === 'UK' ? 'GB' : code;
  }

  // ---------------------------------------------------------------- WGS-84 -> GCJ-02
  // Coarse outline of mainland China as [lat, lon]. A bounding box is not enough: it also
  // swallows Korea, western Japan, northern Vietnam and northern Thailand.
  const MAINLAND = [
    [53.5,121.5],[53.3,125.0],[51.4,126.9],[49.6,127.9],[49.0,130.2],[47.7,131.0],[48.4,134.8],
    [46.5,133.9],[45.0,132.0],[43.0,131.2],[42.4,130.6],[42.9,129.9],[42.0,128.2],[41.5,127.0],
    [41.7,126.6],[40.9,125.8],[40.05,124.4],[39.4,123.4],[38.5,121.2],[37.5,122.9],[36.0,121.3],
    [34.5,120.6],[31.8,122.2],[29.9,122.7],[27.5,121.4],[26.2,119.95],[25.3,119.9],[24.55,118.35],
    [24.3,118.15],[23.2,117.2],[22.4,115.2],[21.6,113.9],[21.2,111.0],[20.0,111.2],[18.0,109.9],
    [18.2,108.5],[19.8,108.4],[21.4,108.1],[21.6,107.5],[22.0,106.7],[22.9,106.6],[23.3,105.4],
    [22.7,104.0],[22.5,103.0],[22.5,102.3],[21.2,101.7],[21.6,100.2],[22.1,99.2],[24.0,97.6],
    [25.4,98.1],[27.6,98.5],[28.3,97.4],[29.0,96.1],[27.9,93.0],[27.9,91.6],[27.3,89.0],
    [28.1,88.2],[27.9,86.5],[28.6,84.2],[30.3,81.2],[31.4,78.8],[32.6,79.0],[34.4,78.2],
    [35.6,76.2],[37.2,74.9],[39.5,73.7],[40.4,75.6],[42.0,80.1],[45.0,80.0],[45.3,82.5],
    [47.1,83.0],[49.1,87.4],[46.5,90.9],[45.1,90.9],[42.7,96.4],[41.7,105.0],[42.4,107.5],
    [42.5,110.0],[43.7,111.9],[45.0,112.0],[46.4,117.4],[46.8,119.9],[47.8,118.4],[47.9,115.6],
    [49.8,116.7],[49.6,117.8],[50.3,119.3],[52.0,120.7]
  ];
  function isInMainlandChina(lat, lon) {
    if (lat >= 22.13 && lat <= 22.52 && lon >= 113.82 && lon <= 114.45) return false; // Hong Kong
    if (lat >= 22.08 && lat <= 22.22 && lon >= 113.52 && lon <= 113.61) return false; // Macau
    let inside = false;
    for (let i = 0, j = MAINLAND.length - 1; i < MAINLAND.length; j = i++) {
      const [yi, xi] = MAINLAND[i], [yj, xj] = MAINLAND[j];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function wgs84ToGcj02(lat, lon) {
    if (!isInMainlandChina(lat, lon)) return { lat, lng: lon };
    const a = 6378245.0, ee = 0.00669342162296594323, PI = Math.PI;
    const x = lon - 105.0, y = lat - 35.0;
    const wave = (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    let dLat = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x)) + wave;
    dLat += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
    dLat += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
    let dLon = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x)) + wave;
    dLon += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
    dLon += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
    const radLat = lat / 180 * PI;
    const magic = 1 - ee * Math.sin(radLat) ** 2;
    const sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180) / ((a * (1 - ee)) / (magic * sqrtMagic) * PI);
    dLon = (dLon * 180) / (a / sqrtMagic * Math.cos(radLat) * PI);
    return { lat: lat + dLat, lng: lon + dLon };
  }

  // ---------------------------------------------------------------- distance and sea legs
  function straightMiles(a, b) {
    const rad = Math.PI / 180;
    const s = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
    return 3958.8 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
  }

  const only = (test, a, b) => test(a) !== test(b);
  const inState = s => p => p.state === s;
  const oneOf = (...ids) => p => ids.includes(p.id);
  // Each rule names a landmass; a leg that has exactly one end on it must cross water.
  const FERRY_LANDMASS = [oneOf('victoria_bc', 'tofino')]; // Vancouver Island
  const FLIGHT_LANDMASS = [
    inState('AK'), inState('CA-NL'), inState('EU-IS'), inState('EU-UK'),
    inState('EA-JP'), inState('EA-TW'), inState('EA-KR'), inState('OC-AU'),
    inState('MEA-MA'), inState('MEA-AE'), inState('MEA-TR'), inState('MEA-ZA'), inState('MEA-TZ'),
    oneOf('hobart', 'cradlemountain'),                          // Bass Strait
    oneOf('auckland', 'rotorua', 'tongariro', 'wellington'),    // Cook Strait
    oneOf('maui', 'haleakala'),                                 // the only two stops sharing a Hawaiian island
    oneOf('okinawa'), oneOf('sapporo'), oneOf('jeju'), oneOf('santorini'), oneOf('glacierbay'),
    oneOf('bali'), oneOf('komodo'), oneOf('palawan'), oneOf('galapagos'),
    oneOf('honolulu'), oneOf('kauai'), oneOf('hawaiivolcanoes')
  ];
  const isYucatan = p => p.state === 'MX-QROO' || p.state === 'MX-YUC';
  const isBajaSur = inState('MX-BCS');

  // null for a drivable leg, otherwise 'flight' or 'ferry' (both are drawn dashed).
  function seaLegType(aId, bId) {
    const a = POIS[aId], b = POIS[bId];
    if (!a || !b || aId === bId) return null;
    if (continentOf(a) !== continentOf(b)) return 'flight';
    if (FLIGHT_LANDMASS.some(t => only(t, a, b))) return 'flight';
    if (FERRY_LANDMASS.some(t => only(t, a, b))) return 'ferry';
    if (only(inState('EU-GR'), a, b) && (a.lon < 15 || b.lon < 15)) return 'flight';
    if (only(oneOf('lofoten'), a, b) && (a.lat < 63 || b.lat < 63)) return 'flight';
    if (only(inState('MEA-EG'), a, b)) return 'ferry'; // Nuweiba-Aqaba, Red Sea
    // Gulf of California: southern Baja <-> mainland Mexico
    if (only(isBajaSur, a, b) && [a, b].every(p => p.state.startsWith('MX-')) &&
        [a, b].every(p => p.state !== 'MX-BC')) return 'flight';
    // Gulf of Mexico: Yucatan <-> eastern US and Canada
    const isEast = p => countryOf(p) !== 'MX' && p.lon > -93;
    if ((isYucatan(a) && isEast(b)) || (isYucatan(b) && isEast(a))) return 'flight';
    return null;
  }

  function legInfo(aId, bId) {
    const a = POIS[aId], b = POIS[bId];
    const sea = seaLegType(aId, bId);
    const straight = straightMiles(a, b);
    if (sea === 'flight') return { sea, miles: Math.round(straight), hours: straight / FLIGHT_MPH + FLIGHT_OVERHEAD_H };
    if (sea === 'ferry') return { sea, miles: Math.round(straight), hours: straight / FERRY_MPH + FERRY_OVERHEAD_H };
    const miles = straight * ROAD_FACTOR;
    return { sea: null, miles: Math.round(miles), hours: miles / ROAD_MPH };
  }

  // ---------------------------------------------------------------- geometry
  function corridor(aId, bId) {
    const fwd = HWY_CORRIDORS[`${aId}|${bId}`];
    if (fwd) return { hwy: fwd.hwy, pts: fwd.pts };
    const rev = HWY_CORRIDORS[`${bId}|${aId}`];
    return rev ? { hwy: rev.hwy, pts: [...rev.pts].reverse() } : null;
  }

  // Preset corridor if there is one, otherwise a gentle bend that is only an estimate.
  function roadPath(aId, bId) {
    const c = corridor(aId, bId);
    if (c) return c.pts;
    const a = POIS[aId], b = POIS[bId];
    const bothUS = countryOf(a) === 'US' && countryOf(b) === 'US';
    const northOfBorder = (lat, lon) => { // keep US-US estimates out of Mexico
      if (!bothUS || lon < -117.5 || lon > -104 || lat < 30 || lat > 33.5) return [lat, lon];
      let min = 31.85;
      if (lon <= -114.6) min = 32.72;
      else if (lon <= -111) min = 32.72 - ((lon + 114.6) / 3.6) * 1.15;
      return [Math.max(lat, min), lon];
    };
    const dLat = b.lat - a.lat, dLon = b.lon - a.lon;
    return [
      [a.lat, a.lon],
      northOfBorder(a.lat + dLat * 0.33 + Math.abs(dLon) * 0.05, a.lon + dLon * 0.33),
      northOfBorder(a.lat + dLat * 0.67 + Math.abs(dLon) * 0.04, a.lon + dLon * 0.67),
      [b.lat, b.lon]
    ];
  }

  // The part of a path between two fractions of its length: one day of a multi-day drive.
  function slicePath(pts, from, to) {
    if (from <= 0 && to >= 1) return pts;
    const len = [0];
    for (let i = 1; i < pts.length; i++) {
      const k = Math.cos((pts[i][0] + pts[i - 1][0]) / 2 * Math.PI / 180);
      len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], (pts[i][1] - pts[i - 1][1]) * k));
    }
    const total = len[len.length - 1];
    const at = f => {
      const d = f * total;
      let i = 1;
      while (i < len.length - 1 && len[i] < d) i++;
      const t = (d - len[i - 1]) / ((len[i] - len[i - 1]) || 1);
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
    };
    return [at(from), ...pts.filter((_, i) => len[i] > from * total && len[i] < to * total), at(to)];
  }

  // Curved flight/ferry line. Returns two copies when it crosses the antimeridian, so a flat
  // map shows it leaving one edge and arriving at the other instead of crossing the world.
  function seaPaths(aId, bId) {
    const a = POIS[aId], b = POIS[bId];
    const arc = (lon1, lon2) => {
      const lift = Math.min(8, Math.abs(lon1 - lon2) * 0.14);
      const cLat = (a.lat + b.lat) / 2 + lift * 2, cLon = (lon1 + lon2) / 2;
      return Array.from({ length: 25 }, (_, i) => {
        const t = i / 24, u = 1 - t;
        return [u * u * a.lat + 2 * u * t * cLat + t * t * b.lat, u * u * lon1 + 2 * u * t * cLon + t * t * lon2];
      });
    };
    const d = b.lon - a.lon;
    if (Math.abs(d) <= 180) return [arc(a.lon, b.lon)];
    const turn = d > 0 ? -360 : 360;
    return [arc(a.lon, b.lon + turn), arc(a.lon - turn, b.lon)];
  }

  // ---------------------------------------------------------------- stop order (nearest neighbour + 2-opt)
  function optimizeLoop(ids, originId) {
    const nodes = [originId, ...new Set(ids.filter(id => id !== originId && POIS[id]))];
    const n = nodes.length;
    if (n === 1) return [originId];
    const cost = Array.from({ length: n }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        cost[i][j] = cost[j][i] = straightMiles(POIS[nodes[i]], POIS[nodes[j]]) +
          (seaLegType(nodes[i], nodes[j]) ? SEA_PENALTY_MI : 0);
      }
    }
    const tour = [0];
    const left = new Set(Array.from({ length: n - 1 }, (_, i) => i + 1));
    while (left.size) {
      const last = tour[tour.length - 1];
      let best = -1;
      for (const c of left) if (best < 0 || cost[last][c] < cost[last][best]) best = c;
      tour.push(best);
      left.delete(best);
    }
    tour.push(0);
    for (let improved = true, guard = 0; improved && guard < 120; guard++) {
      improved = false;
      for (let i = 1; i < tour.length - 2; i++) {
        for (let k = i + 1; k < tour.length - 1; k++) {
          const before = cost[tour[i - 1]][tour[i]] + cost[tour[k]][tour[k + 1]];
          const after = cost[tour[i - 1]][tour[k]] + cost[tour[i]][tour[k + 1]];
          if (after + 0.5 < before) {
            for (let l = i, r = k; l < r; l++, r--) [tour[l], tour[r]] = [tour[r], tour[l]];
            improved = true;
          }
        }
      }
    }
    return tour.map(i => nodes[i]);
  }

  // ---------------------------------------------------------------- day planning
  // opts: { origin, selectedIds, idealHours, limitHours, originPlay, colorMode }
  // No driving day exceeds limitHours; a longer road leg is split with overnight stops en route.
  function buildItinerary(opts) {
    const ideal = opts.idealHours, limit = Math.max(opts.idealHours, opts.limitHours);
    const route = optimizeLoop(opts.selectedIds, opts.origin);
    const days = [];
    const newDay = () => ({ legs: [], miles: 0, driveHours: 0, seaHours: 0 });
    let cur = newDay();
    const hoursOf = d => d.driveHours + d.seaHours;
    const close = () => { if (cur.legs.length) { days.push(cur); cur = newDay(); } };
    const add = leg => {
      cur.legs.push(leg);
      cur.miles += leg.miles;
      cur[leg.sea ? 'seaHours' : 'driveHours'] += leg.hours;
    };

    if (opts.originPlay) days.push({ ...newDay(), originPlay: true });
    for (let i = 0; i < route.length - 1; i++) {
      const from = route[i], to = route[i + 1];
      const info = legInfo(from, to);
      const c = info.sea ? null : corridor(from, to);
      const base = { from, to, sea: info.sea, hwy: c ? c.hwy : '', estimated: !info.sea && !c };

      if (!info.sea && info.hours > limit) {
        close();
        const parts = Math.max(Math.ceil(info.hours / limit), Math.round(info.hours / ideal));
        for (let p = 0; p < parts; p++) {
          if (p) close();
          add({ ...base, miles: Math.round(info.miles / parts), hours: info.hours / parts,
            part: p + 1, parts, fracFrom: p / parts, fracTo: (p + 1) / parts });
        }
        continue;
      }
      const now = hoursOf(cur), then = now + info.hours;
      // Go past the ideal only if that lands closer to it than stopping here would.
      const fits = then <= ideal || (then <= limit && then - ideal < ideal - now);
      if (cur.legs.length && !fits) close();
      add({ ...base, miles: info.miles, hours: info.hours, part: 1, parts: 1, fracFrom: 0, fracTo: 1 });
    }
    close();
    if (!days.length) days.push(newDay());

    const palette = opts.colorMode === 'week' ? WEEK_COLORS : DAY_COLORS;
    days.forEach((d, i) => {
      d.color = palette[(opts.colorMode === 'week' ? Math.floor(i / 7) : i) % palette.length];
      d.overIdeal = d.driveHours > ideal + 0.05;
    });
    return { route, days };
  }

  // ---------------------------------------------------------------- choosing stops
  function poisInStates(states) {
    const all = Object.values(POIS);
    if (!states.length) return all;
    const set = new Set(states);
    return all.filter(p => set.has(p.state));
  }

  function presetStops(preset) {
    return preset.ids ? [...preset.ids] : poisInStates(preset.states).map(p => p.id);
  }

  // Places for a trip that starts somewhere new, nearest first. Those across the water count
  // only when too few can be reached by road.
  function nearbyIds(originId) {
    const near = Object.values(POIS).filter(p => p.id !== originId)
      .map(p => ({ id: p.id, d: straightMiles(POIS[originId], p) })).filter(x => x.d < 700).sort((a, b) => a.d - b.d);
    const byRoad = near.filter(x => !seaLegType(originId, x.id));
    return (byRoad.length >= 4 ? byRoad : near).slice(0, 40).map(x => x.id);
  }

  // opts: { origin, activeStates or pool (ids), safetyWeight, mixPct, flexPct }
  function autoSelect(opts) {
    const origin = POIS[opts.origin];
    const rank = p => straightMiles(origin, p) * ROAD_FACTOR
      - (opts.safetyWeight / 100) * (p.safety - 60) * 18
      - (CITY_MICRO[p.id] ? 180 : 0);
    const pool = (opts.pool ? opts.pool.map(id => POIS[id]) : poisInStates(opts.activeStates)).filter(p => p.id !== opts.origin)
      .map(p => ({ p, r: rank(p) })).sort((x, y) => x.r - y.r).map(x => x.p);
    const cities = pool.filter(p => p.type === 'city'), parks = pool.filter(p => p.type === 'park');
    const total = pool.length;
    if (!total) return [opts.origin];

    const flex = Math.max(0, Math.min(1, (opts.flexPct - 100) / 200));
    const min = Math.min(total, 5);
    const max = opts.pool || opts.activeStates.length ? total : Math.min(total, Math.max(24, Math.round(total * 0.45)));
    const target = opts.flexPct >= 300 ? total : Math.round(min + flex * (max - min));

    const wantCities = Math.round(target * opts.mixPct / 100);
    const nCities = Math.min(wantCities, cities.length);
    const nParks = Math.min(target - wantCities, parks.length);
    const chosen = [...cities.slice(0, nCities), ...parks.slice(0, nParks)];
    // Keep the requested ratio; only top up a mixed trip that would be too short to be one.
    if (opts.mixPct > 0 && opts.mixPct < 100) {
      const rest = [...parks.slice(nParks), ...cities.slice(nCities)];
      while (chosen.length < Math.min(3, total)) chosen.push(rest.shift());
    }
    return [opts.origin, ...chosen.map(p => p.id)];
  }

  // Colour of a station's own score. The standard leaves 40-44 and 70-79 undefined;
  // both are read the cautious way. Zones always use the tier stored in the data.
  function scoreTier(score) {
    return score >= 80 ? 'safe' : score >= 45 ? 'warn' : 'danger';
  }

  return {
    REGION_PRESETS, continentOf, countryOf, isInMainlandChina, wgs84ToGcj02, straightMiles, seaLegType,
    legInfo, corridor, roadPath, slicePath, seaPaths, optimizeLoop, buildItinerary, poisInStates,
    presetStops, nearbyIds, autoSelect, scoreTier
  };
}
