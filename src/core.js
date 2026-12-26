// Pure trip logic: no DOM, no map engine. Loaded before app.js; tests load it on its own.
function createCore(DATA) {
  const { POIS, CITY_MICRO, HWY_CORRIDORS, REGION_PRESETS, WEEK_COLORS } = DATA;
  // The route may only be blue, indigo or violet. One palette entry in the data is magenta.
  const DAY_COLORS = DATA.DAY_COLORS.map(c => c === '#d946ef' ? '#7c3aed' : c);

  const ROAD_FACTOR = 1.24;   // straight line -> road distance
  const TOP_MPH = 75; // no road of the road map is driven faster than this on average (a test checks it)
  const FLIGHT_MPH = 480;
  const FLIGHT_OVERHEAD_H = 2.5; // to the airport and checked in, then the bags and the way out
  const FERRY_MPH = 20;
  const FERRY_OVERHEAD_H = 1;
  const BY_ROAD = 60; // stops up to which the order is settled by driving time
  const FLIGHT_WEIGHT_H = 40, FERRY_WEIGHT_H = 6; // what a crossing counts for in that order, in hours of driving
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

  const countryAt = p => p.id === 'macau' ? 'MO' : countryOf(p); // Macau shares Hong Kong's region but not its rules

  // ---------------------------------------------------------------- WGS-84 -> GCJ-02
  // Mainland China from Natural Earth's borders, true to about 2 km on land and wider over the sea; made by tools/china_outline.py.
  // Hong Kong, Macau, Kinmen and Matsu are outside. Edges are kept by degree of latitude, as every point of a route is looked up.
  const MAINLAND = 'urh@quqE_CeH_BMq@lA_AcAvAbCkBu@qH|He@lDvCfNkCtChBzCmFtCDhE_EpIgFKRpDeBlBoAnGlAvCwFe@cE~@_Am@kDx@gAvDyD\\yHcB^mEsL{EAvBkC|B\\pBsAv@{@zDfAz@bAtKwDhBw@jC?hGtAjAt@tEuGfI_@rG_En@cLrM~ExDj@vGzCzFS`CvAPbA|BbIs@rEtFT`Fy@bAjHjLoBlEcDG~@rHpC|BfL~BgQpR|@pBtJjDiAnBoFzAcBvDlF`CzBlEhC?fBbEnB\\}AzFuFlCgFhNf@dBqCfCdE~EpAw@jGdGfDdA]hBv@rB}@h@c@tD`@lEdBn@iF`F`@bCrKnD~@hDhC{AjDLrFgBhAeCdFyCbEj@hCu@l@_BjAR`@rBrNh@lDyEjA~BhBFNfBkB`BXpC_BCe@bCdC`Ma@`BiBdA{Fo@}@zBuMBsFbBMfAxEnNxJhLZhI_CrBUpBzDfJeFvCoEqBcC`KwE~@kG_BeDn@QzDhAt@iB`E~@nA{AbBk@|DFzPeBxE]}@_MgCkEeFsNbB_FsEsC@HyFeGxAUrD{BhCpChFmAl@[tGcBx@e@lImFgBu@rBcDiA{FxEyCuCgH|BmA`GgIHuFiK{BSjCpPkBjH|@nEEbM|ClL~IpO_ExEwKwKeGBo@pCs@Lc@gBkDtAMjGwPg@uEeGIiEwDpBsGNaBkBwF}Ao@m@jBkDoEmGgDeCoEVeAcAwCKjBwIcPsJz@_FaC_DoE`CWtAwFfAoAqC~Aq@yC{B_D~BkGmCwMuAqDn@{Cc@kCdAuJm@uA|AgDb@aIeAcBbA{JIeA~@f@hC_CnBw@~E~Ft@`AjB[bA{JtD_ELoBpBcAiAwBjCoIWqC~FmBCkD|DDhG}H|Dx@nB_BjDdHdDhDEX~BfCxB{HhNxA~EuEpNStHhC~JuAfC}LoKwA@k@aE_BHyMlGsAtDvDjFFjBoIf@}ByGiDcBm@x@lAjEyAtBcDbAPvJdAtD_@jFrFv@w@pHhA`BvGt@`ApFm@zGeAp@wBdLYfLkFpC_AnE~DhDZlFpBvBB~AbB`@rCwCtD`EDvChDjJbI~Bk@`C`A`YhC`GbDz@pDhEhA_AjBRtBpMbEvGWnB|BfEvCnAPcBzB}AvCfBzBxEt@dHeAdAfBp@y@lA|Ap@}C~BlE|IMvCvAhAIlD{CjAF`EaBjEmDSmBtL_E`Gf@|DdEjEHfDcCdEqBdNb@~JiBUuC_FaARcCpKjA~DaE`CfApCm@bDx@tHfG~HlA`J`EnFdJtFxB|E`KfEAxBjDjD`Et@jE{A\\pEyDjFuF~@oR_FgDtAeCM}E~KtFlMfAlOjDC}ApPfEzEDrH_ApA`AdIyA_@Kh@lApCSlGyFjHJtDkCtCKfEoBNy@fBr@fCo@rBnHvArAhDyDzLiC|@{B[m@z@~ClDjHwAjAdBFbDcOhF}C`GaFpAfD`D{AfJhAhCwAfPgGPqDwCkCMwArEhE|FGfF{BjG}AIuAdCoAhIeFrCeBzGqAv@iDo@}@nBmDtAaB{@_@bB_Bj@_A~I|BtLlCnBy@dFyCh@}DzEqEjAo@t@V~BiCD}ClDJ`DfAv@iDpDo@vCv@|BqFbH}ABWjCeDxCyE|Ls@hIcCr@qBw@cBlCsEVi@jQuBhIjAxCdBv@{ApFpLjA~@dDxAInClBQlF{MrFcCbKmCtBgC|FCnDmE|NJpC}Am@gCfAeB_CgCrCNzDaJhMa@|DpA`IwCjESrCoDdAiGbFiD\\wEtEm@xB|JhHkA~IqGc@aC|BaEmFcC|DcEhBaKsCgNnMk@lBuJJeGdC{@iNgBuEnIcAfFwIq@gGiEkAyB{IuBaA^uBzAw@IgAcKcJeN|Kk@~CaAaCiDr@sGeDq@fAi@pT_BzEkHfIsRZsJbCiDQsGkNiCQkD|BuAnF}EpGiBzP{AdD{RfH_Fb@kL`G}LuACrB|BlE_CdDhAtG[hPoBlEDvGwBjEBvFsBnCK~CoE~JoHbAnCjGp@xMwIvCy@pGoBhBeBAqAmC}ABw@wAoCxAaIOkJ|FyEnKY|CzAzCCxBuIjBeA`CaChLl@|I~BhBwE|CmAdG~@nF{F~Iy@uDmBuA@uFeCcEfDqCa@cEcBwB}@gFcCo@m@oCkK~OkBJcF}C_C|CcBw@yGbAuBpDeLf@sEqCoCb@cBbCeHrYCdLlCjDdBk@f@z@E~DqD~GmEhB{C?qClB{AgA[yDwA_@oDhFuItEeFsAaETw@yKiFqDiF`AqBrCqBWyMwIyAgIVkIyMgVHwH}DtCuD_B`CmIa@oGl@oB_K{UtGsBvAaB~Bx@zDwAMwLuDkHj@eEqCyDbEkCyDcIcG_D}@iBoImAcDcFcEIgC{D}@eH|B_^_@cHcCiJl@gNkMcPwEUgEeOkBmAuN_f@RyE}DwLWqGsF}D_AgWcBs@sE|A_BsBmXvFuIoE{ByQmAJsBpIiBJsEsN`AcF_ByB{FxAeBpEiGkC{c@hRoC`C{EcA{LtAkHkBcBv@aBoGs@?oDlNj@xNmBtFo@r@}@]_GiN[}PsBmBoAwNb@yHmI_j@mBuFnAgE~Ey@fBwHoDmQfFmMO_CyFuCmIa@cBlF]jHgBnCqKaDoIiFmQ}CkGsEaXiIeLeHmOeAKaG`HkVxDyVRiIgAgK^{WbCoDdDfAf@o@gA_J}JkRSaP}FsBw@mEgCe@yEPyEhDeGSoQ~CyLmCsLiGaBaCSoXaCeFwAcOwJuJiCXmBcBsClCyCSeFeGXgFkAyGtBwPcBsEyAkRpGKp@cBfAA~AfFdBd@`DeD~C{MdAFrC~E|AoAdDcStC_F@kDbB{B`H}@vDaL?_F`FaG^yI{BmGNwJ|KaL?sGuBsBDcEvFkA`EkOfAb@bGcFpDMr@mAhCb@jQeNjCyI`DeBdBTpC_D`HPx@eBnOlHvJgEvDKzOdQdOvBnCkE~FwAlAkCfCK_AoJnD_K^kF_AmCtC_EGy^`C_JX_OsAiV`AaECyLpBmUvCyJrKiLV}NhHwHvCsNxD{EnDeTs@qUtFtCxGFtBoLha@sQbIqA`TyZrJmA}Bes@|LqmCaF}`@dHcjACs@{Cf@}@uBrAgBxB`@@{KvCcLlJmHxDgHfJ}_AjNse@_Fsq@jLGVeWtBcDyHeM_a@}`BmIawAnBwe@cBgIj@gQm@oMgEkJ_DkNQeHeGuTea@kb@_IwYu@mI_IsJcAeJqDUqHpE}FxKuFdF{Dv@_C|DiEw@mGcF{EYaPwJsCoE}AcGh@oZzGyItBcIxFqt@oIwPkBoK}MsSoJeFsAqIhBwMi@{WuBsS{L}SaAoI{DcDqElAkK_HqJeLkAsHsByDz@s_@oIwC{Ad@aA{InDqEGyFoDmEeF_VzAe[oD}FdBwAs@wClCkCpBoP_@oJfAeJaDaKyAcAeAn@cHY{DzFiE^cCjB}NbYyBw@gB~IkGdB{DvRcL`M{BnUdA|XjTjX}HdQcCnNnAbSu@~NnB~HtFpIcMdT{LzB{E{P_Q?yMgMmESqz@kg@jHkVdBeKNwLpEwUwI}TuG{K_@eDsBwAyBuF_A_[w@iF{CuEoNqA]jJiAhAiBsEqHcBsGuKoIi@mI}LgEwAuAl@AiBuBIoB_EiBh@[sBqDo@aCwCwE}AQcC}KmSeAuHyC}ByBZiCcDmFh@{EfGeKcEaEzO`BlVeAxAoG@qEmNmXkb@GiUsH{i@@aKkD{O`CcBm@s[sBuKd@uDoBuFdByKwA_A~Aw@aBoChBoDh@}InGiNm@eGvGuHt@gNvBgCKaD|AiCSs@mB^i@mAY_LtF{TrAwAg@gE~CaF`EnDk@}JzGwGS}Eh@_@t@hC|AcAt@jDdCOf@iAu@mBvBaGbCVFwCjDuCxBdApAuF|A|Fv@IhC}MnDrAxAtC`OaL~@{CpCBtB|AtAcGr@m@`BhAnAMv@yEfBbDbBb@hAyBaCy@MqCfFdC~Gu@pReUvCC`E{C~EzCdBkClDv@lFgO|Ch@nEdDnE}AzCt@jB_Al@qErEwBvCmHc@aFnBeENeGQeH}@mAFiNgAuAzAcGzDrAQmFlAmFvDiFsAmEbBuFgDkAFkEfA}A|Do@^}HzC}@x@gErB?t@}CnBI|GgPb@}A}@}JtAiEc@iG|N~GnBsDzCKGiGrC^zC}CnACzHhHnC?fJoMfJuBt@sG_CaT|CcIcAgEv@eL{@}ENqG}AsIx@aKyI}GkCM\\eGiIyOq@iH|@wQwHkLcGog@pAiDa@oCfAm@a@{AxBi@ZkD|FfAzFvFfDy@lAkC~IeF~MnLpAnCRvIxD`GhCz@vGqC|AlErDlBbIfB|Aw@tEz@tD`FlEnB~CoDfBlCr@iBjBZhFlLzCaA`GzBAnAvB~@EnCtBhApAcAhCfCl@yAjA|@h@g@X`BrA\\|CpM|KzCfGq@|Av@~CbJ{Knz@oEfF`AfCrDzB`@|DvEd@`G|IMpE`CnHKxF|At@f@vD~HiGff@kK|CpBdCS|F|A~Jk@nB|@bDaFlCMbFtA~BhC`D]pDrErFq@Z|C|A~@a@zLrAdALhHbDdJjAt@d@o@?gEnBgChBYlAjBaDz@r@zAfABcBp@{EhIaKn@g@vGwBk@h@`F}ArCVjBf@u@ZlBdM|DrB}@~AzAl@i@fIvBK|EzCpBmChEGzDn@W|AfFbB?JrAf@cAlB|Al@{@dGlNjBn@YtLfBtLiA~MlAdMbGYj@uAbGgCfBwDxCgB|KxHiAdGsBZRnFz@~@@dLyB|DGzMSfAs@W]rCn@nC]z@_BuCsBpFeAREw@gBbAaA`EeA^pExGoAzEdAaBdAzEfBdBfBS~FvCbDi@F`DdKjIxClHdCf@|DtF\\u@XlNtCfFrAkA_@|EtBr@XxC`DnBa@nFdFvOpC_@HrEw@lApDrAp@`FvBx@rBxGfGxIxAIf@rAjDl@fBnB~EqDHNbLf}@|MpS}BbMxJ_DjHjEeAjNbWlp@rGrg@mWhHkNw]iCtQcRpBev@{{@{LfQqBza@`i@lh@d[nbAhTlCjQzWBbLjMrQmQr`@rRlM`PqE|IyQ~Dsx@zZ{TtKdBbBjN~EPzEwLIgVmJmCkH}ReJuAcEuTk]gL}HeMtIkI~ShL`J}MzMy\\qD_b@zOsj@nh@vMpEzOiEvVhNvl@rQzVtKtArd@p`Aj]jWh`@w~@frAgh@nTInM_[hNeD~JgUvNoGhSsChPrH`YoEhQvs@xCuOnNuLw[ob@_NwBZqM`HyDbIzH~n@[zOtYv\\^bFfMxRlIrXwA`OrYvNnCkAbSfv@dYxBrLjOlChC|SlD?QkCpBjCtH?~@|D|RZbKcNbNxApTzUdBdZ|KlDdXb`@mJ??rX|AaBnC`BlC??wG@CVNtJhAzi@zj@|AhNtIhF[zL~[fW|Pv{@iF|Y`MpKpDh`@OVyFi@eG`I|CtL]zCzDdF|D}Ap@tBIZrIfGrCqKjLnAoDzO|KpQ_DdKpVtNoHzj@nIpNfJ`cAnVvAhGzIjGaB?iUl~@yI~UzWv`@pGpg@l}@sU``Aik@hGoWuFkOwY_P{HsFsYyo@pDgZqEtCvRlZ??vQ{Z?iJdGbJ~{@ _cj@{||EwG?[hCtCrCbCyBf@p@MoC'.split(' ').map(line => decodeAt(line, 1e3));
  const EDGES = {};
  for (const ring of MAINLAND) ring.forEach((p, i) => {
    const q = ring.at(i - 1);
    for (let d = Math.floor(Math.min(p[0], q[0])); d <= Math.max(p[0], q[0]); d++) (EDGES[d] ||= []).push([p, q]);
  });
  function isInMainlandChina(lat, lon) {
    let inside = false;
    for (const [[yi, xi], [yj, xj]] of EDGES[Math.floor(lat)] || []) {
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
  const oneOf = (...ids) => p => ids.includes(p.id) || ids.includes(p.isle); // a university or a cruise port names a stop on its island
  const onIreland = p => p.state === 'EU-IE' || p.isle === 'ireland';
  const among = (...states) => p => states.includes(p.state);
  // Each rule names a landmass; a leg that has exactly one end on it must cross water.
  const FERRY_LANDMASS = [
    oneOf('victoria_bc', 'tofino'),                             // Vancouver Island
    oneOf('mallorca'), oneOf('corsica'), oneOf('sardinia'), oneOf('hvar'), oneOf('corfu'), oneOf('valletta'), // car ferries in the Mediterranean
    oneOf('bali'), oneOf('lombok'),                             // Java-Bali-Lombok, an hour or so each
    oneOf('kohsamui'), oneOf('langkawi'), oneOf('kangarooisland'), oneOf('moorea'),
    // Japan's, South Korea's and Taiwan's smaller islands; Rishiri also lies off Hokkaido and Zamami off Okinawa, see `isle`
    oneOf('rishiri'), oneOf('sado'), oneOf('oki'), oneOf('shodoshima'), oneOf('goto'), oneOf('tsushima'), oneOf('tanegashima'), oneOf('zamami'),
    oneOf('ulleungdo'), oneOf('greenisland'), oneOf('lanyu'),
    oneOf('ushuaia')                                            // Tierra del Fuego: the Primera Angostura ferry across the Strait of Magellan
  ];
  const FLIGHT_LANDMASS = [
    inState('AK'), inState('CA-NL'), inState('EU-IS'), p => p.state === 'EU-UK' && !onIreland(p), onIreland,
    inState('EA-JP'), inState('EA-TW'), inState('EA-KR'), inState('OC-AU'), inState('EU-CY'),
    inState('MEA-MA'), inState('MEA-AE'), inState('MEA-TR'), inState('MEA-MU'), inState('MEA-RE'),
    among('MEA-ZA', 'MEA-NA', 'MEA-BW', 'MEA-ZM', 'MEA-SZ'),   // southern Africa, one road network
    among('MEA-TZ', 'MEA-KE'),                                  // East Africa
    // Rental cars may not cross from Israel into Jordan or Egypt, and Colombia and Ecuador are reached by air:
    // the roads to their neighbours run through areas the UK Foreign Office advises against.
    inState('MEA-IL'), inState('SA-CO'), inState('SA-EC'),
    // The roads from Medellín and Bogotá to the Caribbean coast cross Bajo Cauca, southern Córdoba, Bolívar and Cesar,
    // where the UK Foreign Office advises against all but essential travel (December 2026).
    oneOf('cartagena'),
    among('SEA-IN', 'SEA-NP'), inState('SEA-LK'), inState('SEA-PH'), // Myanmar shuts the way from India to Southeast Asia
    inState('OC-FJ'), inState('OC-WS'), inState('OC-TO'), inState('OC-VU'), inState('OC-NC'), inState('OC-PF'), inState('OC-CK'),
    // countries with universities but no stops: by air, as nobody has checked a way there by road
    inState('SEA-KZ'), inState('SEA-ID'), inState('MEA-SA'), inState('MEA-QA'),
    oneOf('hobart', 'cradlemountain'),                          // Bass Strait
    oneOf('auckland', 'rotorua', 'tongariro', 'wellington'),    // Cook Strait
    oneOf('maui', 'haleakala'),                                 // the only two stops sharing a Hawaiian island
    oneOf('okinawa'), oneOf('yakushima'), oneOf('ishigaki'), oneOf('sapporo'), oneOf('jeju'), oneOf('penghu'), oneOf('kinmen'),
    oneOf('amami'), oneOf('miyakojima'), oneOf('matsu'), oneOf('santorini'), oneOf('crete'), oneOf('sanya'), oneOf('glacierbay'),
    oneOf('komodo'), oneOf('palawan'), oneOf('galapagos'), oneOf('laketoba'), oneOf('bohol'), oneOf('kotakinabalu'), oneOf('kuching'), oneOf('brunei'), // Sumatra, Borneo: Malaysian rental cars may not enter Brunei, which lies between Sabah and Sarawak
    oneOf('madeira'), oneOf('tenerife'), oneOf('rhodes'), oneOf('zanzibar'), oneOf('tanna'), oneOf('borabora'), oneOf('rapanui'),
    oneOf('honolulu'), oneOf('kauai'), oneOf('hawaiivolcanoes')
  ];
  // Car ferries between two places only: elsewhere people drive round, or fly.
  const CAR_FERRIES = [
    [oneOf('zhanjiang'), oneOf('sanya')],                       // Xuwen to Haikou; Hainan is reached by air from everywhere else
    [oneOf('dalian'), oneOf('yantai')],                         // the Bohai Strait
    [oneOf('beppu', 'kunisaki'), oneOf('matsuyama', 'uwajima')], // Kyushu to Shikoku: Saganoseki to Misaki, Beppu to Yawatahama
    [oneOf('nagasaki'), oneOf('amakusa')],                      // Kuchinotsu to Oniike
    [oneOf('wellington'), oneOf('abeltasman', 'kaikoura')],     // Cook Strait, Wellington to Picton
    [oneOf('aomori', 'osorezan'), oneOf('hakodate')]            // Tsugaru Strait: Aomori or Oma to Hakodate
  ];
  // Boats for people without a car, where nobody flies: the hop between these places alone.
  const FOOT_FERRIES = [
    [oneOf('xiamen', 'quanzhou'), oneOf('kinmen')], [oneOf('fuzhou'), oneOf('matsu')],
    [oneOf('tanegashima'), oneOf('yakushima')], [oneOf('busan'), oneOf('tsushima')]
  ];
  // Across the Baltic: Finland and the Baltic states are a long way round by land from Sweden, Norway and Denmark.
  const isFinland = inState('EU-FI'), isBaltic = p => ['EU-EE', 'EU-LV', 'EU-LT'].includes(p.state);
  const isScandinavia = p => ['EU-SE', 'EU-NO', 'EU-DK'].includes(p.state);
  const inFarNorth = oneOf('lofoten', 'tromso', 'abisko', 'rovaniemi');
  function balticLeg(a, b) {
    if (isFinland(b) || isScandinavia(b) && !isFinland(a)) [a, b] = [b, a];
    if (isFinland(a) && b.state === 'EU-EE') return 'ferry'; // Helsinki-Tallinn, two hours
    if (isFinland(a) && isScandinavia(b)) return inFarNorth(a) && inFarNorth(b) ? null : a.lat < 63 && b.lat < 63 && b.state === 'EU-SE' ? 'ferry' : 'flight';
    if (isFinland(a) && !isFinland(b)) return 'flight';
    return isScandinavia(a) && isBaltic(b) ? 'flight' : null;
  }
  const isYucatan = p => p.state === 'MX-QROO' || p.state === 'MX-YUC';
  const isBajaSur = inState('MX-BCS');

  // null for a drivable leg, otherwise 'flight' or 'ferry' (both are drawn dashed).
  // It depends only on the two places, and planning a long trip asks it millions of times, so each answer is kept.
  const seaKnown = new Map();
  function seaLegType(aId, bId) {
    let row = seaKnown.get(aId);
    if (!row) seaKnown.set(aId, row = new Map());
    let type = row.get(bId);
    if (type === undefined) row.set(bId, type = seaRule(aId, bId));
    return type;
  }
  function seaRule(aId, bId) {
    const a = POIS[aId], b = POIS[bId];
    if (!a || !b || aId === bId) return null;
    if (continentOf(a) !== continentOf(b)) return 'flight';
    if ([...CAR_FERRIES, ...FOOT_FERRIES].some(([from, to]) => from(a) && to(b) || from(b) && to(a))) return 'ferry';
    if ([a, b].map(countryOf).sort().join() === 'KH,TH') return 'flight'; // the land border is shut (UK Foreign Office, December 2026), and with it the way to the Thai ferries
    if (FLIGHT_LANDMASS.some(t => only(t, a, b))) return 'flight';
    if (FERRY_LANDMASS.some(t => only(t, a, b))) return 'ferry';
    if (only(inState('EU-GR'), a, b) && (a.lon < 15 || b.lon < 15)) return 'flight';
    // Southern Italy and the far shore of the Adriatic and Ionian seas: the car ferries from Bari and Brindisi to Dubrovnik,
    // Bar, Durrës, Vlorë, Igoumenitsa and Patras are the way across; by road it is round by Trieste.
    const southItaly = p => p.state === 'EU-IT' && p.lat < 42, farShore = p => ['EU-AL', 'EU-ME', 'EU-GR', 'EU-MK'].includes(p.state) || ['EU-HR', 'EU-BA'].includes(p.state) && p.lat < 44;
    if (southItaly(a) && farShore(b) || southItaly(b) && farShore(a)) return 'ferry';
    const baltic = balticLeg(a, b);
    if (baltic) return baltic;
    if (only(inFarNorth, a, b) && (a.lat < 63 || b.lat < 63) && !(isFinland(a) && isFinland(b))) return 'flight';
    if (only(inState('MEA-EG'), a, b)) return 'ferry'; // Nuweiba-Aqaba, Red Sea
    // Buquebus and Colonia Express carry cars across the Río de la Plata; the bridges upriver are a long way round
    if ([a, b].some(p => p.id === 'buenosaires') && [a, b].some(p => p.state === 'SA-UY')) return 'ferry';
    // Gulf of California: southern Baja <-> mainland Mexico
    if (only(isBajaSur, a, b) && [a, b].every(p => p.state.startsWith('MX-')) &&
        [a, b].every(p => p.state !== 'MX-BC')) return 'flight';
    // Gulf of Mexico: Yucatan <-> eastern US and Canada
    const isEast = p => countryOf(p) !== 'MX' && p.lon > -93;
    if ((isYucatan(a) && isEast(b)) || (isYucatan(b) && isEast(a))) return 'flight';
    return null;
  }

  // ---------------------------------------------------------------- the flights we know
  // HOPS.airports: { CODE: { lat, lon, near: a stop on the same land } }; HOPS.routes: { 'AAA-BBB': { airlines: [{ min }] } }.
  const HOPS = DATA.HOPS || { airports: {}, airlines: {}, routes: {} };
  const AIRPORT_MI = 100, AIRPORT_MPH = 40, CHECK_IN_H = 1.5, BAGS_H = 0.5, CHANGE_H = 1.5; // how far we send people to an airport, and what it takes there
  const routesAt = {};
  for (const key of Object.keys(HOPS.routes)) for (const code of key.split('-')) (routesAt[code] ||= []).push(key);
  const airportsKnown = new Map();
  // The airports a stop can use, by road: [{ code, miles }], nearest first.
  function airportsOf(id) {
    let list = airportsKnown.get(id);
    if (!list) {
      const p = POIS[id];
      list = Object.entries(HOPS.airports).map(([code, x]) => ({ code, near: x.near, miles: straightMiles(p, x) }))
        .filter(x => x.miles <= AIRPORT_MI && routesAt[x.code] && (x.near === id || !seaLegType(id, x.near))).sort((a, b) => a.miles - b.miles)
        .map(({ code, miles }) => ({ code, miles: miles * ROAD_FACTOR }));
      airportsKnown.set(id, list);
    }
    return list;
  }
  const airMinutes = key => {
    const known = HOPS.routes[key].airlines.map(x => x.min).filter(Boolean), [a, b] = key.split('-').map(c => HOPS.airports[c]);
    return known.length ? Math.min(...known) : 30 + straightMiles(a, b) / FLIGHT_MPH * 60;
  };
  const routeOf = (x, y) => [`${x}-${y}`, `${y}-${x}`].find(k => HOPS.routes[k]?.airlines.length);
  // The flight that takes the least time from stop to stop, with the drives at both ends, or null: { legs: [{ key, from, to }], hours }.
  // Non-stop where there is one; otherwise one change, between two flights we know.
  const hopsKnown = new Map();
  function hopBetween(aId, bId) {
    let row = hopsKnown.get(aId);
    if (!row) hopsKnown.set(aId, row = new Map());
    if (row.has(bId)) return row.get(bId);
    let best = null;
    if (seaLegType(aId, bId)) {
      for (const x of airportsOf(aId)) for (const y of airportsOf(bId)) {
        const key = routeOf(x.code, y.code), ground = (x.miles + y.miles) / AIRPORT_MPH + CHECK_IN_H + BAGS_H;
        const take = (legs, hours) => { if (!best || legs.length < best.legs.length || legs.length === best.legs.length && hours < best.hours) best = { legs, hours }; };
        if (key) take([{ key, from: x.code, to: y.code }], ground + airMinutes(key) / 60);
        else if (best?.legs.length !== 1) for (const first of routesAt[x.code]) {
          const via = first.split('-').find(c => c !== x.code), second = routeOf(via, y.code);
          if (second && HOPS.routes[first].airlines.length) take([{ key: first, from: x.code, to: via }, { key: second, from: via, to: y.code }], ground + (airMinutes(first) + airMinutes(second)) / 60 + CHANGE_H);
        }
      }
    }
    row.set(bId, best);
    return best;
  }

  // ---------------------------------------------------------------- the ferries we know
  // FERRIES.ports: { key: { lat, lon, near: a stop on the same land } }; FERRIES.lines: [{ a, b, min, wait, car, months }], in minutes.
  const FERRIES = DATA.FERRIES || { ports: {}, lines: [] };
  const WAIT_MIN = 45; // at the quay when the line names no time
  const SEASONAL_H = 3, SHIPS_H = 3, FOOT_H = 6; // hours that count in the choice alone: a line that rests for part of the year, one more ship to catch, and leaving the car behind
  let onDeck = false; // whether a crossing we would fly goes by car ferry where there is one
  const sameLand = (id, near) => id === near || !seaLegType(id, near);
  const QUAY_MPH = 35; // as the crow flies, one speed for all in the choice of a line, or a detour through a country with fast roads would seem to save time
  const landMph = p => (DATA.ROAD_LINES?.mph?.[countryOf(p)] || 45) / ROAD_FACTOR;
  const sailsAt = {};
  FERRIES.lines.forEach((l, i) => { if (!l.stopped) for (const [from, to] of [[l.a, l.b], [l.b, l.a]]) (sailsAt[from] ||= []).push({ line: i, from, to }); });
  const PORTS = Object.keys(sailsAt), quaysFrom = new Map(), sailsKnown = new Map();
  const sailHours = l => (l.min + (l.wait ?? WAIT_MIN)) / 60;
  // From one port to the others on the same land, as the crow flies: [{ to, hours }].
  function quays(key) {
    if (!quaysFrom.has(key)) {
      const p = FERRIES.ports[key];
      quaysFrom.set(key, PORTS.filter(k => k !== key && sameLand(p.near, FERRIES.ports[k].near)).map(to => ({ to, hours: straightMiles(p, FERRIES.ports[to]) / QUAY_MPH })));
    }
    return quaysFrom.get(key);
  }
  // The quickest way over the sea from stop to stop with the drives between, or null: [{ line, from, to }], ports as keys.
  // Lines without cars only where no car ferry goes, or where it is a day's detour and the traveller did not ask to keep the car.
  function sailings(aId, bId, deck) {
    const key = `${aId}|${bId}|${deck ? 1 : 0}`;
    if (sailsKnown.has(key)) return sailsKnown.get(key);
    const a = POIS[aId], b = POIS[bId];
    const search = (cars, most = Infinity) => {
      const best = new Map(), done = new Set(), ashore = new Map(); // best: off the ship at a port; ashore: driven to it
      const reach = (map, k, hours, by) => { if (hours < (map.get(k)?.hours ?? Infinity)) map.set(k, { hours, by }); };
      for (const k of PORTS) if (sameLand(aId, FERRIES.ports[k].near)) reach(ashore, k, straightMiles(a, FERRIES.ports[k]) / QUAY_MPH, null);
      let end = null;
      for (;;) {
        let at = null, land = false;
        for (const [map, isLand] of [[ashore, true], [best, false]]) for (const [k, x] of map) if (!done.has(`${isLand}${k}`) && (!at || x.hours < at.hours)) { at = { k, ...x }; land = isLand; }
        if (!at || at.hours >= (end ? end.hours : most)) break;
        done.add(`${land}${at.k}`);
        for (const s of sailsAt[at.k]) {
          const l = FERRIES.lines[s.line];
          if (cars && !l.car) continue;
          // never back to a land the trip has touched: that would only dodge a road we do not send people on
          const land = FERRIES.ports[s.to].near;
          let back = sameLand(aId, land);
          for (let x = at.by; x && !back; x = x.before) back = sameLand(FERRIES.ports[x.to].near, land);
          if (back) continue;
          reach(best, s.to, at.hours + sailHours(l) + (l.months ? SEASONAL_H : 0) + (at.by ? SHIPS_H : 0), { ...s, before: at.by });
        }
        if (land) continue;
        const p = FERRIES.ports[at.k];
        if (sameLand(bId, p.near)) {
          const hours = at.hours + straightMiles(p, b) / QUAY_MPH;
          if (hours < (end ? end.hours : most)) end = { hours, by: at.by };
        }
        for (const q of quays(at.k)) reach(ashore, q.to, at.hours + q.hours, at.by);
      }
      const list = [];
      for (let x = end?.by; x; x = x.before) list.unshift({ line: x.line, from: x.from, to: x.to });
      return end && { list, hours: end.hours };
    };
    const car = search(true), found = (!car ? search(false) : !deck && car.hours > FOOT_H && search(false, car.hours - FOOT_H) || car)?.list || null;
    sailsKnown.set(key, found);
    return found;
  }
  // A crossing piece by piece: { road: true } from the stop to the quay, { line } over the sea, and on by road. Each piece has
  // miles, hours and its two ends, { id } a stop or { port }.
  const waysKnown = new Map();
  function crossingWay(aId, bId, deck = onDeck) {
    const sails = sailings(aId, bId, deck), key = `${aId}|${bId}|${deck ? 1 : 0}|${shutKey}`; // the drives go round a road that is shut
    if (!sails || waysKnown.has(key)) return waysKnown.get(key) || null;
    const place = x => x.port ? FERRIES.ports[x.port] : POIS[x.id], stopOf = x => x.port ? FERRIES.ports[x.port].near : x.id;
    const drive = (from, to) => {
      const straight = straightMiles(place(from), place(to)), a = stopOf(from), b = stopOf(to), stops = [a, b];
      if (straight <= 40 || a === b) return { road: true, from, to, stops, miles: straight * ROAD_FACTOR, hours: straight / landMph(POIS[a]) };
      // the road between the two stops, as far as the quay is off it
      const info = legInfo(a, b), off = Math.min(2, straight / straightMiles(POIS[a], POIS[b]));
      return { road: true, from, to, stops, miles: info.miles * off, hours: info.hours * off };
    };
    const out = [];
    let at = { id: aId };
    for (const s of sails) {
      out.push(drive(at, { port: s.from }), { line: s.line, from: { port: s.from }, to: { port: s.to }, miles: straightMiles(FERRIES.ports[s.from], FERRIES.ports[s.to]), hours: sailHours(FERRIES.lines[s.line]) });
      at = { port: s.to };
    }
    out.push(drive(at, { id: bId }));
    const way = out.filter(x => !x.road || x.miles > 0.3); // some quays share a port
    waysKnown.set(key, way);
    return way;
  }
  // The days of a crossing: no more than `limit` hours of driving in one; a ship may take the whole night. Each is a list of
  // pieces with the part of the piece that falls on that day, f0 to f1.
  function crossingDays(way, limit) {
    const days = [[]];
    let driven = 0;
    for (const x of way) {
      if (!x.road) { days.at(-1).push({ ...x, f0: 0, f1: 1 }); continue; }
      const n = x.hours > limit ? Math.ceil(x.hours / limit) : 1;
      for (let i = 0; i < n; i++) {
        const part = { ...x, miles: x.miles / n, hours: x.hours / n, f0: i / n, f1: (i + 1) / n };
        if (driven + part.hours > limit + 0.01 && days.at(-1).length) { days.push([]); driven = 0; }
        days.at(-1).push(part);
        driven += part.hours;
      }
    }
    return days;
  }

  // How a leg over water is made: by car ferry instead of by air where the traveller wants to keep the car.
  const DECK_MOST = 40; // hours
  // Hours it takes to bring the car across where people fly, or null: no car ferry, or a trip of its own.
  function deckHours(aId, bId) {
    const way = seaLegType(aId, bId) === 'flight' && crossingWay(aId, bId, true), hours = way && way.every(x => x.road || FERRIES.lines[x.line].car) && way.reduce((s, x) => s + x.hours, 0);
    return hours && hours < DECK_MOST ? hours : null;
  }
  const legSea = (aId, bId) => onDeck && deckHours(aId, bId) ? 'ferry' : seaLegType(aId, bId);
  function legInfo(aId, bId) {
    const a = POIS[aId], b = POIS[bId];
    const sea = legSea(aId, bId), way = sea === 'ferry' && crossingWay(aId, bId);
    if (way) return { sea, way, miles: Math.round(way.reduce((s, x) => s + x.miles, 0)), hours: way.reduce((s, x) => s + x.hours, 0) };
    const straight = straightMiles(a, b), hop = sea === 'flight' && hopBetween(aId, bId);
    if (hop) return { sea, miles: Math.round(straight), hours: hop.hours };
    if (sea === 'flight') return { sea, miles: Math.round(straight), hours: straight / FLIGHT_MPH + FLIGHT_OVERHEAD_H };
    if (sea === 'ferry') return { sea, miles: Math.round(straight), hours: straight / FERRY_MPH + FERRY_OVERHEAD_H };
    const road = roadBetween(aId, bId);
    const set = !road && (DATA.ROAD_LINES?.set?.[`${aId}|${bId}`] || DATA.ROAD_LINES?.set?.[`${bId}|${aId}`])?.split(' '); // by a ferry or a car train on the way
    if (set) return { sea: null, miles: +set[0], hours: set[1] / 60 };
    // Without a road, a guess; a preset corridor has at least the length of the line it draws.
    const line = !road && corridor(aId, bId)?.pts.map(([lat, lon]) => ({ lat, lon }));
    const miles = road ? road.miles : Math.max(straight * ROAD_FACTOR, line ? line.slice(1).reduce((s, p, i) => s + straightMiles(line[i], p), 0) : 0);
    return { sea: null, miles: Math.round(miles), hours: road ? road.hours : miles / Math.min(...[a, b].map(p => DATA.ROAD_LINES?.mph?.[countryOf(p)] || 40)) };
  }

  // How many miles, as the crow flies, an hour's drive gets away from a stop: the middle one of the drives to the stops 60 to 350 miles off.
  const crow = new Map();
  function crowMph(id) {
    if (!POIS[id]) return 40;
    if (!crow.has(id)) {
      const all = Object.values(POIS).filter(p => !isExtra(p)).map(p => [straightMiles(POIS[id], p), p.id]).filter(([d, to]) => d > 60 && d < 350 && !seaLegType(id, to))
        .map(([d, to]) => d / under([], () => legInfo(id, to)).hours).sort((x, y) => x - y);
      crow.set(id, all.length ? all[all.length >> 1] : (DATA.ROAD_LINES?.mph?.[countryOf(POIS[id])] || 50) / ROAD_FACTOR);
    }
    return crow.get(id);
  }

  // ---------------------------------------------------------------- geometry
  function corridor(aId, bId) {
    const fwd = HWY_CORRIDORS[`${aId}|${bId}`];
    if (fwd) return { hwy: fwd.hwy, pts: fwd.pts };
    const rev = HWY_CORRIDORS[`${bId}|${aId}`];
    return rev ? { hwy: reverseHwy(rev.hwy), pts: [...rev.pts].reverse() } : null;
  }
  // Each corridor is stored one way only. Driven the other way the roads come in the opposite order and
  // N/S and E/W swap; remarks that describe the original direction are dropped.
  const OPPOSITE = { N: 'S', S: 'N', E: 'W', W: 'E' };
  function reverseHwy(text) {
    const [, roads, , note = ''] = text.match(/^(.*?)(\s*[(（]([^()（）]*)[)）])?$/);
    const flip = s => s.split(/ ?(➔|→) ?/).reverse().map(x => /^[➔→]$/.test(x) ? ` ${x} ` : x).join('')
      .replace(/(\d\w*(?:\(\w\))? |Cuota )([NSEW])(?![\w'’])/g, (_, road, way) => road + OPPOSITE[way])
      .replace('Ruta 5 Norte', 'Ruta 5 Sur').replace('南下', '北上');
    return flip(roads) + (note && !/[達下赴進接遊]|西行|上雪山| to /.test(note) ? ` (${flip(note)})` : '');
  }

  // ---------------------------------------------------------------- real roads
  // Lines traced along a public road map: one for most corridors, and a network for every other pair.
  const LINES = DATA.ROAD_LINES || { corridors: {}, roads: [] };
  // Roads shut for the winter (build.mjs, tools/winter.mjs): for each road of the page and each corridor those it runs over, as [which, from, to],
  // the last two being parts of its length; the way round each; and the stops a car cannot reach while they are shut.
  const WINTER = DATA.WINTER || { roads: [], rows: {}, corridors: {}, ways: [], stops: {} };
  let shutNow = [], shutKey = ''; // the ones shut for the trip being planned or shown, see inSeason
  const anyShut = over => !!over && over.some(i => shutNow.includes(i));
  function under(list, make) {
    const was = shutNow;
    season(list);
    try { return make(); } finally { season(was); }
  }
  function season(list = []) {
    shutNow = [...new Set(list)].sort((a, b) => a - b);
    shutKey = shutNow.join();
  }
  const over = list => list?.length ? [...new Set(list.map(x => x[0]))] : null;
  const ABROAD = 5; // a road through a third country counts as this many times longer
  // No way through for a holiday: war, or borders shut to visitors by car. A trip with a stop in one of them may use its roads.
  const CLOSED = ['UA', 'MM', 'VE', 'PK', 'AF', 'SY', 'IQ', 'YE', 'LY', 'SD', 'SS', 'SO'];
  // Never on any route, not even the long way round, and no stop there.
  const NEVER = ['RU', 'BY', 'KP', 'IR'];
  // Land borders shut between two countries that are otherwise open: Thailand and Cambodia (UK Foreign Office, December 2026), and India and China,
  // whose three passes reopened in 2025 and 2026 for border trade and pilgrim groups; nothing we found lets a visitor's car across.
  const SHUT = [['TH', 'KH'], ['IN', 'CN']];
  const DETOUR = 20;
  // From this row on the roads are those of OpenStreetMap, whose minutes are driving times. They cover these countries, where
  // Natural Earth's few roads serve only drives that leave them. Elsewhere the minutes only tell which way is quicker, but for
  // the last rows, from GAPS on: each is the road between two stops where Natural Earth has none, or one far too long.
  const TIMED = LINES.timed ?? Infinity, GAPS = LINES.gaps ?? Infinity, TIMED_LANDS = ['CN', 'HK', 'MO', 'JP', 'KR', 'TW'];
  const network = new Map(); // junction or stop -> [{ to, miles, minutes, hours, timed, land, name, row, back, through }]
  // Miles per country in driving order. A stretch with one code lies in that country all the way.
  const THROUGH = DATA.ROAD_COUNTRIES || { roads: '', corridors: {} };
  const milesIn = (text, miles) => text ? text.split(' ').map(x => { const [, code, d] = x.match(/^(\w\w)([\d.]*)$/); return [code, d ? +d : miles]; }) : [];
  const roadLands = THROUGH.roads.split(',');
  // The part of a road that is expressway, in fiftieths, one character for each row (see addRoads); East Asia's are told by their number instead.
  const fastOf = i => { const c = i < GAPS ? LINES.fast?.[i] : LINES.fast2?.[i - GAPS]; return c ? (c.charCodeAt(0) - 48) / 50 : null; };
  // A road from one to the other by way of a third country (Bangkok to the Mekong through Laos) never meets the shut border.
  const barred = through => through.some(([code], i) => NEVER.includes(code) || i && SHUT.some(pair => pair.includes(code) && pair.includes(through[i - 1][0]) && code !== through[i - 1][0]));
  // The countries a road runs through, as codes, and whether one of them is closed: read once, used in every search. So is its cost in
  // minutes: where they are driving times a mile counts six seconds on top, or a way 50 miles longer would win by a minute.
  const withCodes = edge => Object.assign(edge, { codes: edge.through.map(([code]) => code), closed: edge.through.some(([code]) => CLOSED.includes(code)),
    cost: edge.minutes + edge.miles / 10 });
  // The roads traced from a cruise port to its nearest stops (portOnly) meet near the port, so a leg between two other stops never uses them.
  [...LINES.roads, ...(DATA.PORT_ROADS?.roads || []).map((row, j) => [row, DATA.PORT_ROADS.ports[j].split(' ')])].forEach((row, i) => {
    const portOnly = Array.isArray(row) ? row[1] : null;
    if (portOnly) row = row[0];
    const [a, b, miles, minutes, land, name] = row.split(' ', 6);
    const timed = !portOnly && i >= TIMED;
    const edge = withCodes({ miles: +miles, minutes: +minutes, hours: minutes / 60, timed, fast: portOnly ? 0 : fastOf(i), whole: !portOnly && i >= GAPS, land, name: name === '-' ? '' : name.replace('_', ' '), boat: portOnly ? '' : LINES.boats?.[i], row, portOnly, over: portOnly ? null : over(WINTER.rows[i]), through: milesIn(land === '-' ? roadLands[i] : land, +miles) });
    if (barred(edge.through)) return;
    for (const [from, to, back] of [[a, b, false], [b, a, true]]) {
      if (!network.has(from)) network.set(from, []);
      network.get(from).push({ ...edge, to, back });
    }
  });
  // The ways round, each between two stops: taken only while a road the usual way needs is shut.
  for (const w of WINTER.ways) {
    const [a, b, miles, minutes] = w.row.split(' ', 4);
    const edge = withCodes({ miles: +miles, minutes: +minutes, hours: minutes / 60, timed: !!w.timed, fast: w.fast ? (w.fast.charCodeAt(0) - 48) / 50 : 0, whole: true, land: '-', name: '', boat: w.boat, row: w.row,
      over: w.over?.length ? w.over : null, instead: w.instead, at: w.at, through: milesIn(w.lands, +miles) });
    if (!barred(edge.through)) for (const [from, to, back] of [[a, b, false], [b, a, true]]) network.get(from)?.push({ ...edge, to, back });
  }
  const usable = e => shutNow.length ? !anyShut(e.over) && (!e.instead || anyShut(e.instead)) : !e.instead;
  // Quickest way from one stop to the others, given the countries the trip may use. The search stops once `to` is settled
  // and is kept, so the next call from the same place carries on from there; the answers are those of a full search.
  const waysFrom = new Map();
  function ways(from, lands, to) {
    const ends = [from, to].filter(id => POIS[id] && isExtra(POIS[id])), key = `${from} ${lands.join()} ${ends.join()} ${shutKey}`;
    let search = waysFrom.get(key);
    if (!search) waysFrom.set(key, search = { best: new Map([[from, { minutes: 0 }]]), keys: [0], nodes: [from] });
    // A binary heap kept as two arrays, minutes and places, so a long search makes no garbage.
    const { best, keys, nodes } = search;
    const push = (m, node) => {
      let i = keys.push(m) - 1;
      nodes.push(node);
      for (let up; i && keys[up = (i - 1) >> 1] > m; i = up) { keys[i] = keys[up]; nodes[i] = nodes[up]; }
      keys[i] = m;
      nodes[i] = node;
    };
    const pop = () => {
      const top = nodes[0], lastKey = keys.pop(), lastNode = nodes.pop(), n = keys.length;
      if (n) {
        let i = 0;
        for (let k; (k = 2 * i + 1) < n; i = k) {
          if (k + 1 < n && keys[k + 1] < keys[k]) k++;
          if (keys[k] >= lastKey) break;
          keys[i] = keys[k];
          nodes[i] = nodes[k];
        }
        keys[i] = lastKey;
        nodes[i] = lastNode;
      }
      return top;
    };
    // A car from the mainland cannot cut through Mongolia or Kyrgyzstan between two places in China either.
    const china = lands.includes('CN'), timedOnly = TIMED < Infinity && lands.every(code => TIMED_LANDS.includes(code)), barredFor = code => !lands.includes(code) && (CLOSED.includes(code) || china && code !== 'HK' && code !== 'MO');
    for (let goal = best.get(to); keys.length && !goal?.done; goal ||= best.get(to)) {
      const minutes = keys[0], at = pop(), here = best.get(at);
      if (minutes > here.minutes) continue;
      here.done = true;
      if (at !== from && POIS[at] && isExtra(POIS[at])) continue; // a road may end at a port or a university, never pass through one
      for (const e of network.get(at) || []) {
        if (e.portOnly && !e.portOnly.some(id => ends.includes(id)) || timedOnly && !e.timed || !usable(e)) continue;
        const shut = (e.closed || china) && e.codes.some(barredFor);
        const m = minutes + e.cost * (shut ? DETOUR : e.land === '-' || lands.includes(e.land) || e.land === 'MO' && lands.includes('HK') ? 1 : ABROAD);
        const known = best.get(e.to);
        if (known) {
          if (known.minutes <= m) continue;
          known.minutes = m;
          known.from = at;
          known.edge = e;
        } else best.set(e.to, { minutes: m, from: at, edge: e });
        push(m, e.to);
      }
    }
    return best;
  }
  // The road map was drawn for the stops. A university or a cruise port also joins it at the nearest point of any road, over a straight last stretch:
  // for a port that is only the fallback where the roads traced from it (port_roads.json) go a long way round, as in Shanghai.
  const JOIN_MILES = 40, SPUR_MPH = 35;
  const isExtra = p => p.type === 'campus' || p.type === 'port';
  let roadLines = null;
  const joined = new Map(); // university or port -> where it joins, or null when no road is near
  function joinRoad(id) {
    if (!isExtra(POIS[id]) || joined.has(id)) return;
    roadLines ||= LINES.roads.map((row, i) => {
      const [a, b, miles, minutes, land, name] = row.split(' ', 6);
      return { a, b, miles: +miles, minutes: +minutes, timed: i >= TIMED, shut: WINTER.rows[i] || [], fast: fastOf(i), land, through: milesIn(land === '-' ? roadLands[i] : land, +miles), name: name === '-' ? '' : name.replace('_', ' '), pts: decodeAt(row.slice(row.lastIndexOf(' ') + 1), 1e4) };
    }).filter(road => !barred(road.through));
    const { lat, lon } = POIS[id], k = Math.cos(lat * Math.PI / 180), gap = q => Math.hypot(q[0] - lat, (q[1] - lon) * k) * 69;
    let best = { spur: JOIN_MILES };
    const timedOnly = TIMED < Infinity && TIMED_LANDS.includes(countryAt(POIS[id]));
    for (const road of roadLines) if (road.timed || !timedOnly) road.pts.forEach((q, i) => { const spur = gap(q); if (spur < best.spur) best = { spur, road, i }; });
    joined.set(id, best.road ? best : null);
    if (!best.road) return;
    const { road, i } = best, spur = Math.max(0.3, best.spur * ROAD_FACTOR);
    const len = road.pts.map((q, j) => j ? straightMiles({ lat: q[0], lon: q[1] }, { lat: road.pts[j - 1][0], lon: road.pts[j - 1][1] }) : 0);
    const upTo = n => len.slice(0, n + 1).reduce((x, y) => x + y, 0) / (len.reduce((x, y) => x + y, 0) || 1);
    const link = (to, part, extra, pts, from, till) => { // from one part of the road's length to the other
      const miles = road.miles * part + extra, minutes = road.minutes * part + extra / SPUR_MPH * 60;
      const edge = withCodes({ miles, minutes, hours: minutes / 60, timed: road.timed, fast: road.fast, land: road.land, through: road.through, name: road.name, line: pts, over: over(road.shut.filter(x => x[1] < till && x[2] > from)) });
      for (const [from, end, back] of [[id, to, false], [to, id, true]]) {
        if (!network.has(from)) network.set(from, []);
        network.get(from).push({ ...edge, to: end, back });
      }
    };
    link(road.a, upTo(i), spur, [[lat, lon], ...road.pts.slice(0, i + 1).reverse()], 0, upTo(i));
    link(road.b, 1 - upTo(i), spur, [[lat, lon], ...road.pts.slice(i)], upTo(i), 1);
    for (const [other, at] of joined) { // two on the same stretch need not go round by its end
      if (other === id || at?.road !== road) continue;
      const [lo, hi] = [i, at.i].sort((x, y) => x - y), between = road.pts.slice(lo, hi + 1);
      link(other, Math.abs(upTo(i) - upTo(at.i)), spur + Math.max(0.3, at.spur * ROAD_FACTOR), [[lat, lon], ...(i <= at.i ? between : between.reverse()), [POIS[other].lat, POIS[other].lon]], ...[upTo(i), upTo(at.i)].sort((x, y) => x - y));
    }
    waysFrom.clear();
  }
  // A property worked out the first time it is read, then kept: planning wants only the miles of most roads it looks at.
  const later = (obj, key, make) => Object.defineProperty(obj, key, { configurable: true, enumerable: true,
    get() { const value = make(); Object.defineProperty(obj, key, { value, enumerable: true }); return value; } });
  // { miles, hours, names, lands, pts() } along real roads, or null when the road map has no sensible way. The hours come from OpenStreetMap, which asks for a credit.
  const roadsKnown = new Map();
  function roadBetween(aId, bId) {
    if (aId > bId) {
      const r = roadBetween(bId, aId);
      if (!r) return r;
      const { miles, hours, boats, over, blocked, round } = r, back = { miles, hours, boats, over, blocked, round, at: r.at, pts: () => r.pts().reverse() };
      later(back, 'names', () => [...r.names].reverse());
      return later(back, 'lands', () => [...r.lands].reverse());
    }
    const key = `${aId}|${bId}`;
    if (!roadsKnown.has(key)) roadsKnown.set(key, under([], () => findRoad(aId, bId)));
    const usual = roadsKnown.get(key);
    if (!usual || !anyShut(usual.over)) return usual;
    const now = `${key} ${shutKey}`;
    if (!roadsKnown.has(now)) roadsKnown.set(now, wayRound(usual, findRoad(aId, bId)));
    return roadsKnown.get(now);
  }
  // What is taken instead of a road that is shut, and how much further it is; or, when nothing else leads there, the usual road, said to be blocked.
  function wayRound(usual, other) {
    const shut = usual.over.filter(i => shutNow.includes(i)), extra = other ? { round: { shut, miles: other.miles - usual.miles, hours: other.hours - usual.hours } } : { blocked: shut };
    const road = other || usual, out = { miles: road.miles, hours: road.hours, boats: road.boats, over: road.over, at: road.at, pts: road.pts, ...extra };
    later(out, 'names', () => road.names);
    return later(out, 'lands', () => road.lands);
  }
  function findRoad(aId, bId) {
    if (seaLegType(aId, bId)) return null;
    const known = LINES.corridors[`${aId}|${bId}`], turned = LINES.corridors[`${bId}|${aId}`], meets = over(WINTER.corridors[`${aId}|${bId}`] || WINTER.corridors[`${bId}|${aId}`]);
    if ((known || turned) && !anyShut(meets)) {
      const [miles, line, minutes] = (known || turned).split(' ');
      return later({ miles: +miles, hours: minutes / 60, names: [], over: meets || [], pts: () => known ? decodeAt(line, 1e4) : decodeAt(line, 1e4).reverse() }, 'lands', () => {
        const lands = milesIn(THROUGH.corridors[`${aId}|${bId}`] || THROUGH.corridors[`${bId}|${aId}`], 0);
        return known ? lands : lands.reverse();
      });
    }
    const a = POIS[aId], b = POIS[bId];
    joinRoad(aId);
    joinRoad(bId);
    // A road traced between these very stops is the way, though Natural Earth's minutes may promise a quicker one further round.
    const whole = network.get(aId)?.filter(e => e.whole && e.to === bId && usable(e)).sort((x, y) => x.cost - y.cost)[0], edges = whole ? [whole] : [];
    if (!whole && !shutNow.length && corridor(aId, bId)) return null; // a corridor that could not be traced keeps its own line
    if (!whole) {
      const best = ways(aId, [countryOf(a), countryOf(b)], bId);
      if (!best.has(bId)) return null;
      for (let at = bId; at !== aId; at = best.get(at).from) edges.push(best.get(at).edge);
      edges.reverse();
    }
    const miles = edges.reduce((s, e) => s + e.miles, 0);
    // Grand Canyon to Zion really is 250 miles round for 99 across; much more than that is a gap in the road map.
    // OpenStreetMap's has no such gaps: Taiwan's two sides really are that far apart by road.
    // In winter the way round a mountain road may be a very long one.
    if (miles > straightMiles(a, b) * 5 + (shutNow.length ? 250 : 40) && !edges.every(e => e.timed) && !LINES.round?.includes(aId < bId ? `${aId}|${bId}` : `${bId}|${aId}`)) return null;
    // The map was not drawn for universities and ports, so a long way round to one mostly means its own road is missing.
    if ([a, b].some(isExtra) && miles > straightMiles(a, b) * 1.8 + 10) return null;
    const road = { miles, hours: edges.reduce((s, e) => s + e.hours, 0), over: [...new Set(edges.flatMap(e => e.over || []))], at: Object.assign({}, ...edges.map(e => e.at)), boats: edges.map(e => e.boat).filter(Boolean).join(', '), pts: () => edges.flatMap((e, i) => {
      const pts = e.line ? [...e.line] : decodeAt(e.row.slice(e.row.lastIndexOf(' ') + 1), 1e4);
      return (e.back ? pts.reverse() : pts).slice(i ? 1 : 0);
    }) };
    later(road, 'names', () => {
      const runs = [];
      for (const e of edges) {
        const last = runs[runs.length - 1];
        if (last && last.name === e.name) last.miles += e.miles; else runs.push({ name: e.name, miles: e.miles });
      }
      let least = Math.max(8, miles * 0.08), names;
      do {
        names = runs.filter(r => r.name && r.miles >= least).map(r => r.name).filter((n, i, all) => n !== all[i - 1]);
        least *= 1.3;
      } while (names.length > 4);
      return names;
    });
    return later(road, 'lands', () => {
      const lands = new Map();
      for (const e of edges) for (const [code, d] of e.back ? [...e.through].reverse() : e.through) lands.set(code, (lands.get(code) || 0) + d);
      return [...lands];
    });
  }

  // Countries a drive runs through, in order, from the first stop's to the last one's. The outlines and the road
  // map are coarse, so a few miles across a border do not count (Neum in Bosnia has had a bypass since 2022).
  const PASSING = 6;
  function landsBetween(aId, bId) {
    const from = countryAt(POIS[aId]), to = countryAt(POIS[bId]), way = aId !== bId && legSea(aId, bId) === 'ferry' && crossingWay(aId, bId);
    if (way) return [...new Set([from, ...way.filter(x => x.road && x.miles >= PASSING).flatMap(driveLands), to])]; // the ship may land in a third one
    const mid = (roadBetween(aId, bId)?.lands || []).filter(([code, d]) => d >= PASSING && code !== from && code !== to).map(([code]) => code);
    return [...new Set([from, ...mid, to])];
  }

  // The same for a drive to or from a quay, which may lie across the border from the stop it is counted with.
  function driveLands(x) {
    // the country of that stop only where the way goes on through it: from Calais by Bruges to Berlin, not to Paris
    const begin = (e, list) => { const land = e.port && FERRIES.ports[e.port].land, rest = list.slice(1); return !land ? list : rest.includes(land) ? rest : [land, ...list]; };
    return [...new Set(begin(x.to, begin(x.from, landsBetween(...x.stops)).reverse()).reverse())];
  }

  // The real road if it is known, then the preset corridor, otherwise a gentle bend that is only an estimate.
  function roadPath(aId, bId) {
    const road = roadBetween(aId, bId);
    if (road) return road.pts();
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
  const seaPaths = (aId, bId) => seaArcs(POIS[aId], POIS[bId]);
  // What a day of a crossing looks like on the map: [{ pts, sea, again }], the drives along their roads and the sailing
  // from quay to quay.
  function crossingPaths(way) {
    return way.flatMap(x => {
      const place = e => e.port ? FERRIES.ports[e.port] : POIS[e.id], a = place(x.from), b = place(x.to);
      if (!x.road) return seaArcs(a, b).map((pts, i) => ({ pts, sea: true, again: i > 0 }));
      const [from, to] = x.stops, start = [a.lat, a.lon], end = [b.lat, b.lon];
      let pts = from === to || x.miles < 40 * ROAD_FACTOR ? [] : roadPath(from, to);
      // a quay lies before the stop it is named after, or beyond it: leave the road where it comes closest
      const nearest = p => pts.reduce((best, q, i) => { const d = (q[0] - p.lat) ** 2 + ((q[1] - p.lon) * Math.cos(p.lat * Math.PI / 180)) ** 2; return d < best.d ? { d, i } : best; }, { d: Infinity, i: 0 }).i;
      if (pts.length) pts = pts.slice(x.from.port ? nearest(a) : 0, x.to.port ? nearest(b) + 1 : undefined);
      return { pts: slicePath([start, ...pts, end], x.f0 ?? 0, x.f1 ?? 1), sea: false };
    });
  }
  function seaArcs(a, b) {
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
  // Ends at endId; without one the route is a loop back to the start.
  function optimizeRoute(ids, originId, endId = originId) {
    const loop = endId === originId;
    const nodes = [originId, ...new Set(ids.filter(id => id !== originId && id !== endId && POIS[id]))];
    const stops = nodes.length - 1;
    if (!loop) nodes.push(endId);
    const n = nodes.length, last = loop ? 0 : n - 1;
    if (n === 1) return [originId];
    const cost = Array.from({ length: n }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        cost[i][j] = cost[j][i] = straightMiles(POIS[nodes[i]], POIS[nodes[j]]) +
          (seaLegType(nodes[i], nodes[j]) ? SEA_PENALTY_MI : 0);
      }
    }
    const nearestFirst = (first, final) => {
      const tour = [first];
      const left = new Set(Array.from({ length: stops }, (_, i) => i + 1));
      while (left.size) {
        const at = tour[tour.length - 1];
        let best = -1;
        for (const c of left) if (best < 0 || cost[at][c] < cost[at][best]) best = c;
        tour.push(best);
        left.delete(best);
      }
      return [...tour, final];
    };
    const length = tour => tour.reduce((s, x, i) => i ? s + cost[tour[i - 1]][x] : 0, 0);
    let tour = twoOpt(nearestFirst(0, last), cost);
    if (!loop) { // a one-way route built from its start can strand stops; try from the end as well
      const back = twoOpt(nearestFirst(last, 0).reverse(), cost);
      if (length(back) < length(tour)) tour = back;
    }
    if (n > 3 && n <= BY_ROAD) tour = byRoad(tour, nodes);
    return tour.map(i => nodes[i]);
  }
  // The straight line misleads where a range or a bay lies between two stops, so a trip of ordinary size is put in order
  // once more by driving time. A crossing weighs far more than the drive it saves: the car stays behind on a flight.
  function byRoad(tour, nodes) {
    const n = nodes.length, cost = Array.from({ length: n }, () => new Float64Array(n));
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const [a, b] = [nodes[i], nodes[j]], { sea, hours } = legInfo(a, b);
        cost[i][j] = cost[j][i] = hours * (sea || corridor(a, b) || roadBetween(a, b) ? 1 : 1.5) + ({ flight: FLIGHT_WEIGHT_H, ferry: FERRY_WEIGHT_H }[sea] || 0);
      }
    }
    const length = t => t.reduce((s, x, i) => i ? s + cost[t[i - 1]][x] : 0, 0);
    let best = tour;
    for (let guard = 0; guard < 40; guard++) {
      const next = moveStops(twoOpt([...best], cost, 0.05), cost);
      if (length(next) > length(best) - 0.05) break;
      best = next;
    }
    return best;
  }
  // Takes one, two or three stops in a row out of the tour and puts them where they cost least, either way round.
  function moveStops(tour, cost) {
    for (let size = 1; size <= 3; size++) {
      for (let i = 1; i + size < tour.length; i++) {
        const seg = tour.slice(i, i + size), rest = [...tour.slice(0, i), ...tour.slice(i + size)], [first, last] = [seg[0], seg[size - 1]];
        const saved = cost[tour[i - 1]][first] + cost[last][tour[i + size]] - cost[tour[i - 1]][tour[i + size]];
        let gain = 0.05, at = 0, turned = false;
        for (let j = 1; j < rest.length; j++) {
          const [a, b] = [rest[j - 1], rest[j]], stay = saved + cost[a][b];
          if (stay - cost[a][first] - cost[last][b] > gain) { gain = stay - cost[a][first] - cost[last][b]; at = j; turned = false; }
          if (stay - cost[a][last] - cost[first][b] > gain) { gain = stay - cost[a][last] - cost[first][b]; at = j; turned = true; }
        }
        if (at) tour = [...rest.slice(0, at), ...(turned ? seg.reverse() : seg), ...rest.slice(at)];
      }
    }
    return tour;
  }
  // The first and last places never move.
  function twoOpt(tour, cost, least = 0.5) {
    for (let improved = true, guard = 0; improved && guard < 120; guard++) {
      improved = false;
      for (let i = 1; i < tour.length - 2; i++) {
        for (let k = i + 1; k < tour.length - 1; k++) {
          const before = cost[tour[i - 1]][tour[i]] + cost[tour[k]][tour[k + 1]];
          const after = cost[tour[i - 1]][tour[k]] + cost[tour[i]][tour[k + 1]];
          if (after + least < before) {
            for (let l = i, r = k; l < r; l++, r--) [tour[l], tour[r]] = [tour[r], tour[l]];
            improved = true;
          }
        }
      }
    }
    return tour;
  }

  // ---------------------------------------------------------------- day planning
  // opts: { origin, end, selectedIds, idealHours, limitHours, originPlay, colorMode, days, reverse, route }
  // reverse drives a loop the other way round; route is a finished order that is used as it is.
  // No driving day exceeds limitHours; a longer road leg is split with overnight stops en route.
  // A day holds the driving and the time at the stops. Where a stop is reached too late to see it, the day ends there
  // and the visit opens the next one (`morning`); a visit and a long drive that do not fit together get a day each.
  // days spreads a short trip over that many days; it never squeezes a long one. Days that are still left are spent
  // at the stops with the most to see, unless rest is false. `driving` counts the days before those.
  // The limit is the most a traveller will put up with, not a day to aim for: EU rules let a lorry driver drive nine hours
  // a day. So where the number of days is given and leaves room, no day goes over nine hours, or over the ideal if that is more.
  const LONG_DAY = 9;
  const buildItinerary = opts => calmly(opts, x => x.voyage ? cruiseTrip(x, false) : itinerary(x));
  function calmly(opts, make) {
    for (let most = Math.max(opts.idealHours, LONG_DAY); opts.days && most < opts.limitHours; most += 0.5) {
      const plan = make({ ...opts, limitHours: most });
      if (plan.days.length <= opts.days) return plan;
    }
    return make(opts);
  }
  function itinerary(opts) {
    const ideal = opts.idealHours, limit = Math.max(opts.idealHours, opts.limitHours);
    const route = opts.route || optimizeRoute(opts.selectedIds, opts.origin, opts.end || opts.origin);
    if (opts.reverse && !opts.route && route[0] === route[route.length - 1]) route.reverse();
    const legs = [];
    for (let i = 0; i < route.length - 1; i++) {
      const from = route[i], to = route[i + 1];
      const info = legInfo(from, to);
      if (info.way) {
        const days = crossingDays(info.way, limit), sum = (list, k) => list.reduce((s, x) => s + x[k], 0);
        let done = 0;
        days.forEach((way, p) => {
          const drives = way.filter(x => x.road), hours = sum(way, 'hours');
          legs.push({ from, to, sea: way.some(x => !x.road) ? info.sea : null, way, hwy: '', estimated: false, boats: '', over: [], miles: Math.round(sum(way, 'miles')), hours, drive: sum(drives, 'hours'),
            part: p + 1, parts: days.length, fracFrom: done / info.hours, fracTo: (done += hours) / info.hours });
        });
        continue;
      }
      const road = info.sea ? null : roadBetween(from, to), c = info.sea || road?.round ? null : corridor(from, to);
      const parts = !info.sea && info.hours > limit ? Math.max(Math.ceil(info.hours / limit), Math.round(info.hours / ideal)) : 1;
      for (let p = 0; p < parts; p++) {
        legs.push({ from, to, sea: info.sea, hwy: c ? c.hwy : road ? road.names.join(' ➔ ') : '', estimated: !info.sea && !c && !road, boats: road?.boats || '', over: road?.over || [], ...(road?.round && { round: road.round, at: road.at }), ...(road?.blocked && { blocked: road.blocked }),
          miles: parts > 1 ? Math.round(info.miles / parts) : info.miles, hours: info.hours / parts,
          part: p + 1, parts, fracFrom: p / parts, fracTo: (p + 1) / parts });
      }
    }
    const rules = dayRules(opts, ideal, limit);
    let groups = fillDays(legs, rules);
    const want = Math.min(Math.max(legs.length, groups.length), (opts.days || 0) - (opts.originPlay ? 1 : 0));
    if (want && want >= groups.length) groups = spreadDays(legs, want, rules) || groups;

    const days = groups.map(({ legs: list, morning = '', stay }) => {
      const sum = (key, keep = () => true) => list.reduce((s, l) => keep(l) ? s + l[key] : s, 0);
      return { legs: list, miles: sum('miles'), driveHours: sum('hours', l => !l.sea) + sum('drive', l => l.sea && l.way), seaHours: sum('hours', l => l.sea) - sum('drive', l => l.sea && l.way), morning, ...(stay && { stay, owed: true }) }; // owed: the only visit to that stop
    });
    const empty = { legs: [], miles: 0, driveHours: 0, seaHours: 0 };
    if (opts.originPlay) days.unshift({ ...empty, stay: opts.origin });
    const driving = days.length;
    if (opts.rest !== false && driving < (opts.days || 0)) restDays(days, opts.days - driving, opts.originPlay ? '' : opts.origin);
    if (!days.length) days.push({ ...empty });

    const palette = opts.colorMode === 'week' ? WEEK_COLORS : DAY_COLORS;
    days.forEach((d, i) => {
      d.color = palette[(opts.colorMode === 'week' ? Math.floor(i / 7) : i) % palette.length];
      d.overIdeal = d.driveHours > ideal + 0.05;
    });
    return { route, days, driving };
  }
  // ---------------------------------------------------------------- a cruise inside the trip
  // opts.voyage: { port, to, nights, at }: the port the ship sails from, the stop or port where a one-way cruise ends
  // (empty for a round trip), the nights on board, and where its calls are, [lat, lon] each.
  // The drive is cut at the port. A round trip takes the port into the route where it costs least, and the drive goes on
  // from there once the ship is back. A one-way cruise leaves the car behind: the drive before it ends at the first port
  // and the drive after it starts at the second, each stop going with the half it adds the least to.
  // The day that reaches the port ends there, so the night before boarding is spent in the port city and a slow road
  // cannot make anyone miss the ship; only a short drive straight to the port is left for the morning of boarding. Then a day for each night on
  // board. The morning after the last night the ship is in, and that day's drive starts from there, or, with nothing
  // left to drive, it is a day of its own.
  const BLANK = () => ({ legs: [], miles: 0, driveHours: 0, seaHours: 0 }), BOARD_HOURS = 2;
  function cruiseTrip(opts, timed) {
    const v = opts.voyage, from = v.port, to = v.to || v.port, nights = v.nights;
    const origin = opts.origin, end = opts.end || origin;
    const ids = [...new Set(opts.selectedIds || [])].filter(id => POIS[id] && ![origin, end, from, to].includes(id));
    let first, second;
    if (to === from) {
      const route = optimizeRoute(from === origin || from === end ? ids : [...ids, from], origin, end);
      const at = from === origin ? 0 : route.lastIndexOf(from);
      [first, second] = [route.slice(0, at + 1), route.slice(at)];
    } else {
      const detour = (a, b, id) => straightMiles(POIS[a], POIS[id]) + straightMiles(POIS[id], POIS[b]) - straightMiles(POIS[a], POIS[b]);
      const before = from === origin ? [] : to === end ? ids : ids.filter(id => detour(origin, from, id) <= detour(to, end, id));
      first = from === origin ? [origin] : optimizeRoute(before, origin, from);
      second = optimizeRoute(ids.filter(id => !before.includes(id)), to, end);
    }
    const base = { ...opts, voyage: null, reverse: false, rest: false, days: 0 }, later = n => iso => iso && new Date(utcDay(iso) + n * DAY_MS).toISOString().slice(0, 10);
    const short = (route, more) => route.length > 1 ? buildItinerary({ ...base, ...more, route }) : null;
    const drive = p => p ? p.days.reduce((s, d) => s + d.driveHours, 0) : 0;
    // As short as each half goes, to share out the days the trip has to spare by the hours each half drives.
    const after = { originPlay: false, dayStops: opts.dayStops };
    // A short drive straight to the ship is left for the morning of boarding, the night before at the stop ahead of it:
    // only on a road we know, in one country, as a border queue or a guessed road could make anyone miss the ship.
    const onto = first.length > 1 ? short(first.slice(-2), { originPlay: false }) : null, go = onto?.days[0], leg = go?.legs[0];
    const board = go && onto.days.length === 1 && go.legs.length === 1 && leg.parts === 1 && !leg.sea && !leg.estimated &&
      countryOf(POIS[leg.from]) === countryOf(POIS[leg.to]) && go.driveHours <= BOARD_HOURS ? go : null;
    const ahead = board ? first.slice(0, -1) : first;
    let a = short(ahead, {}), b = short(second, after);
    const head = a ? a.days.length : opts.originPlay ? 1 : 0, spare = Math.max(0, (opts.days || 0) - head - nights - (b ? b.days.length : 1));
    const toA = a && b ? Math.round(spare * drive(a) / (drive(a) + drive(b) || 1)) : a ? spare : 0;
    const make = (route, more) => (timed ? retime : buildItinerary)({ ...base, ...more, route, rest: opts.rest });
    if (a && (timed || toA)) a = make(ahead, { days: a.days.length + toA });
    const lenA = a ? a.days.length : head, shift = later(lenA + nights);
    if (b && (timed || spare - toA)) b = make(second, { ...after, days: b.days.length + spare - toA, startDate: shift(opts.startDate), today: shift(opts.today) });
    else if (b) b = short(second, { ...after, startDate: shift(opts.startDate), today: shift(opts.today) });

    const ship = { port: from, to, nights }, days = a ? [...a.days] : opts.originPlay ? [{ ...BLANK(), stay: origin }] : [];
    const firstNight = days.length;
    for (let night = 1; night <= nights; night++) {
      const drive = night === 1 && board ? { legs: board.legs, miles: board.miles, driveHours: board.driveHours, seaHours: board.seaHours } : {};
      days.push({ ...BLANK(), ...drive, cruise: { ...ship, night } });
    }
    if (b) days.push({ ...b.days[0], ashore: to }, ...b.days.slice(1));
    else days.push({ ...BLANK(), cruise: { ...ship, ashore: true } });
    const palette = opts.colorMode === 'week' ? WEEK_COLORS : DAY_COLORS;
    days.forEach((d, i) => {
      d.color = palette[(opts.colorMode === 'week' ? Math.floor(i / 7) : i) % palette.length];
      d.overIdeal = d.driveHours > opts.idealHours + 0.05;
    });
    const driving = (a ? a.driving : head) + nights + (b ? b.driving : 1);
    return { route: [...first, ...second], days, driving, voyage: { ...v, firstNight }, ...(timed && { extraHours: (a?.extraHours || 0) + (b?.extraHours || 0) }) };
  }
  // The dashed line of a cruise: from the port through its calls in the order they are listed to where it ends. Only a
  // sketch of the order, not of the sea route. Each step goes the short way round; a line over the antimeridian comes
  // twice, as seaPaths does.
  function cruisePaths(v) {
    const at = id => [POIS[id].lat, POIS[id].lon], pts = [at(v.port), ...v.at, at(v.to || v.port)], line = [pts[0]];
    for (const [lat, lon] of pts.slice(1)) line.push([lat, lon + 360 * Math.round((line.at(-1)[1] - lon) / 360)]);
    const lons = line.map(p => p[1]), over = Math.max(...lons) > 180 ? -360 : Math.min(...lons) < -180 ? 360 : 0;
    return over ? [line, line.map(([lat, lon]) => [lat, lon + over])] : [line];
  }

  // Whole days a stop is worth beyond the hours a driving day leaves for it: what its sources suggest, or for a city
  // one day for every five sights we list.
  const SIGHTS = DATA.CITY_ATTRACTIONS || {}, sightsAt = id => DATA.SIGHT_COUNTS?.[id] ?? (SIGHTS[id] || []).length, REST_MOST = 2;
  const restRoom = id => Math.min(REST_MOST, STAYS[id] ? Math.round(((STAYS[id].max || STAYS[id].min) - planStay(id)) / 8)
    : POIS[id].type === 'city' ? Math.floor(sightsAt(id) / 5) : 0);
  // Puts up to `spare` days without driving after the days that end at a stop. Nobody needs a day off at home.
  function restDays(days, spare, home) {
    const room = new Map(), extra = new Map(), share = ([id, left]) => left / (1 + (extra.get(id) || 0)); // spread over the stops
    const at = d => d.stay || (d.legs.length && d.legs[d.legs.length - 1].part === d.legs[d.legs.length - 1].parts ? d.legs[d.legs.length - 1].to : '');
    for (const d of days) if (at(d) && at(d) !== home && !room.has(at(d))) room.set(at(d), restRoom(at(d)) - (d.stay ? 1 : 0));
    for (; spare > 0; spare--) {
      const [id] = [...room].filter(([x, left]) => left > (extra.get(x) || 0)).reduce((a, b) => share(b) > share(a) ? b : a, ['', 0]);
      if (!id) break;
      extra.set(id, (extra.get(id) || 0) + 1);
    }
    for (let i = days.length - 1; i >= 0; i--) {
      const id = at(days[i]), n = extra.get(id);
      if (!n || days.findIndex(d => at(d) === id) !== i) continue;
      const owed = days[i + 1]?.morning === id;
      if (owed) days[i + 1].morning = ''; // the free day is when it is seen
      days.splice(i + 1, 0, ...Array.from({ length: n }, () => ({ legs: [], miles: 0, driveHours: 0, seaHours: 0, stay: id, owed })));
    }
  }
  // What fits into one day, by the clock at the place. Without a start date the opening hours are today's.
  // A day is the driving hours asked for and four more at the stops, so more driving also means a longer day.
  const DAY_EXTRA = 4, LATEST = 22; // the second: when a day is over at the latest
  function dayRules(opts, ideal, limit) {
    const base = utcDay(opts.startDate || opts.today || new Date().toISOString().slice(0, 10)), depart = opts.departHour ?? 9;
    const room = Math.max(6, Math.min(ideal + DAY_EXTRA, LATEST - depart));
    return {
      ideal, limit, room, most: opts.dayStops || Infinity,
      // Times are hours after midnight UTC: `zero` when the day begins, `t` when the car leaves.
      start(n, from, morning) {
        const day = base + (n + (opts.originPlay ? 1 : 0)) * DAY_MS, zero = depart - zoneOffset(from, day);
        if (!morning) return { day, zero, t: zero, seen: 0 };
        const w = visitHours(morning, day), seen = planStay(morning);
        return { day, zero, t: Math.max(zero, w ? w.opens - zoneOffset(morning, day) : zero) + seen, seen };
      },
      // When a visit on arrival would be over; null when the place is shut by then or the day too short.
      visit(id, { day, zero }, at) {
        const shift = zoneOffset(id, day), w = visitHours(id, day);
        if (w && at + shift > w.last) return null;
        const done = Math.max(at, w ? w.opens - shift : at) + planStay(id);
        const dusk = opts.startDate && POIS[id].type === 'park' ? sunTime(id, day, false) : null;
        return done - zero > room || (dusk !== null && done + shift > dusk + 0.5) ? null : done;
      }
    };
  }
  // As few days as the hours allow. Each part of a split leg starts a new day.
  function fillDays(legs, rules) {
    const { ideal, limit, room, most } = rules, days = [];
    let today = null, driven = 0, morning = '';
    legs.forEach((l, i) => {
      const then = driven + l.hours;
      // Go past the ideal only if that lands closer to it than stopping here would.
      const fits = then <= ideal || (then <= limit && then - ideal < ideal - driven);
      if (!today || morning || l.parts > 1 || !fits || today.legs.length >= most || today.t + l.hours - today.zero > room) {
        let begin = rules.start(days.length, l.from, morning);
        if (morning && begin.t + l.hours - begin.zero > room + 1.5) {
          days.push({ legs: [], stay: morning });
          morning = '';
          begin = rules.start(days.length, l.from, '');
        }
        days.push(today = { legs: [], morning, ...begin });
        driven = 0;
        morning = '';
      }
      today.legs.push(l);
      driven += l.hours;
      today.t += l.hours;
      if (l.part < l.parts || i === legs.length - 1) return;
      const done = rules.visit(l.to, today, today.t);
      if (done === null) morning = l.to; else today.t = done;
    });
    return days;
  }
  // Exactly `count` days, as even as possible, counting time at the stops as well as the driving.
  const STOP_HOURS = 1.5, STAY_MOST = 4; // unknown stays, and the most one stop may take out of a driving day
  // Hours a plan keeps for a stop: the middle of what its sources suggest.
  const STAYS = DATA.STAYS?.stops || {};
  const planStay = id => STAYS[id] ? Math.min(STAY_MOST, Math.max(0.5, (STAYS[id].min + (STAYS[id].max || STAYS[id].min)) / 2)) : STOP_HOURS;
  const stayAfter = l => l.part < l.parts ? 0 : planStay(l.to);
  function spreadDays(legs, count, rules) {
    const { ideal, limit, room, most } = rules, n = legs.length;
    const share = legs.reduce((s, l, i) => s + l.hours + (i < n - 1 ? stayAfter(l) : 0), 0) / count;
    // best[day][legs driven][1 when the last stop is still to be seen]
    const table = fill => Array.from({ length: count + 1 }, () => Array.from({ length: n + 1 }, () => [fill, fill]));
    const best = table(Infinity), how = table(null);
    best[0][0][0] = 0;
    for (let d = 1; d <= count; d++) {
      for (let from = 0; from < n; from++) {
        for (const open of [0, 1]) {
          const before = best[d - 1][from][open];
          if (before === Infinity) continue;
          const morning = open ? legs[from - 1].to : '';
          const put = (to, still, cost) => { if (cost < best[d][to][still]) { best[d][to][still] = cost; how[d][to][still] = [from, open]; } };
          if (open) put(from, 0, before + (planStay(morning) - share) ** 2 + 4);
          const begin = rules.start(d - 1, legs[from].from, morning);
          let { t, seen: busy } = begin, h = 0;
          for (let to = from + 1; to <= n; to++) {
            const l = legs[to - 1];
            if (to - from > 1 && (h + l.hours > limit || l.parts > 1 || to - from > most || t + l.hours - begin.zero > room)) break;
            h += l.hours;
            t += l.hours;
            busy += l.hours;
            const cost = () => before + (busy - share) ** 2 + 9 * Math.max(0, h - ideal) ** 2 + 9 * Math.max(0, t - begin.zero - room) ** 2;
            if (to === n || l.part < l.parts) { put(to, 0, cost()); break; }
            const done = rules.visit(l.to, begin, t);
            if (done === null) { put(to, 1, cost()); break; }
            busy += done - t;
            t = done;
            put(to, 0, cost());
          }
        }
      }
    }
    if (best[count][n][0] === Infinity) return null;
    const days = [];
    for (let d = count, to = n, still = 0; d; d--) {
      const [from, open] = how[d][to][still];
      days.unshift(from === to ? { legs: [], stay: legs[to - 1].to } : { legs: legs.slice(from, to), morning: open ? legs[from - 1].to : '' });
      [to, still] = [from, open];
    }
    return days;
  }

  // ---------------------------------------------------------------- the clock: opening hours and rush hours
  const HOURS = DATA.VISIT_HOURS || {}, ZONES = DATA.ZONES || {};
  const DAY_MS = 864e5;
  const utcDay = iso => Date.parse(iso + 'T00:00:00Z');
  const zoneParts = new Map(), zoneCache = new Map();
  // Hours ahead of UTC at midday, so daylight saving is right for the date.
  function zoneOffset(id, day) {
    const zone = ZONES[id];
    if (!zone) return Math.round(POIS[id].lon / 15);
    const key = zone + day;
    if (!zoneCache.has(key)) {
      if (!zoneParts.has(zone)) {
        try { zoneParts.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })); } catch { zoneParts.set(zone, null); } // a browser older than the zone's name
      }
      if (!zoneParts.get(zone)) return Math.round(POIS[id].lon / 15);
      const p = Object.fromEntries(zoneParts.get(zone).formatToParts(day + DAY_MS / 2).map(x => [x.type, +x.value]));
      zoneCache.set(key, (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - day - DAY_MS / 2) / 36e5);
    }
    return zoneCache.get(key);
  }
  // Clock time of sunrise or sunset, good to a few minutes. Null when the sun does not rise or set.
  function sunTime(id, day, rising) {
    const { lat, lon } = POIS[id], rad = Math.PI / 180;
    const n = (day - Date.UTC(new Date(day).getUTCFullYear(), 0, 0)) / DAY_MS, b = 2 * Math.PI * (n - 81) / 365;
    const minutes = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b), tilt = 23.45 * Math.sin(b) * rad;
    const cos = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(tilt)) / (Math.cos(lat * rad) * Math.cos(tilt));
    if (Math.abs(cos) > 1) return null;
    return 12 - minutes / 60 - lon / 15 + zoneOffset(id, day) + (rising ? -1 : 1) * Math.acos(cos) / rad / 15;
  }
  // { opens, until, kind } in local hours, or null when the stop is open all day or its hours are not known.
  function visitHours(id, day) {
    const month = new Date(day).getUTCMonth() + 1;
    const row = (HOURS[id] || []).find(r => !r.months || (r.months[0] <= r.months[1] ? month >= r.months[0] && month <= r.months[1] : month >= r.months[0] || month <= r.months[1]));
    if (!row) return null;
    const at = v => v === 'sr' || v === 'ss' ? sunTime(id, day, v === 'sr') : v;
    const opens = at(row.opens), until = at(row.until);
    return opens === null || until === null ? null : { opens, until, last: row.kind.endsWith('c') ? until - 1 : until, kind: row.kind };
  }
  // Morning and evening peaks. INRIX counts 3-6 PM; TomTom's 2026 index sees the evening build from 3-4 PM until 6 PM
  // and a morning peak spread around 7-9 AM.
  const PEAKS = [[7, 9], [15, 18]];
  const isBigCity = id => POIS[id].type === 'city' && !!CITY_MICRO[id];
  // Jams that depend on the direction. Las Vegas Sun, 1 Aug 2021: Southern Californians driving home bring I-15 south
  // of Las Vegas to a near standstill on Sundays.
  const JAMS = [{ from: ['lv', 'rrc', 'hoover', 'vof'], to: ['la', 'sd'], weekday: 0, hours: [10, 19], key: 'jamI15' }];

  // Walks through a plan hour by hour. opts: { origin, startDate: 'YYYY-MM-DD' or '', today, departHour }
  // Without a start date every day counts as a weekday, and the sun is today's.
  function clock(plan, opts) {
    const base = utcDay(opts.startDate || opts.today || new Date().toISOString().slice(0, 10));
    const issues = [], days = [];
    const loop = plan.route[0] === plan.route[plan.route.length - 1];
    let nextMorning = null;
    plan.days.forEach((d, i) => {
      const day = base + i * DAY_MS, weekday = opts.startDate ? new Date(day).getUTCDay() : null;
      const rec = { day, weekday, stops: [], stays: [], morning: null, tomorrow: '' }; // tomorrow: why the last stop waits, shut or late
      days.push(rec);
      if (!d.legs.length) { nextMorning = null; return; } // a day at the stop leaves time for what was shut last night
      const local = (id, t) => t + zoneOffset(id, day);
      const peak = (id, t) => isBigCity(id) && weekday !== 0 && weekday !== 6 && PEAKS.some(([a, b]) => local(id, t) >= a && local(id, t) < b);
      const flag = (kind, id, extra) => issues.push({ kind, id, dayIndex: i, ...extra });
      let t = (opts.departHour ?? 9) - zoneOffset(d.legs[0].from, day); // hours after midnight UTC
      if (nextMorning) {
        const w = visitHours(nextMorning, day);
        t = Math.max(t, w ? w.opens - zoneOffset(nextMorning, day) : t) + planStay(nextMorning);
        rec.morning = nextMorning;
        nextMorning = null;
      }
      rec.start = local(d.legs[0].from, t);
      if (d.legs[0].part === 1 && !d.legs[0].sea && peak(d.legs[0].from, t)) flag('rushOut', d.legs[0].from, { at: rec.start });
      d.legs.forEach((l, k) => {
        const jam = !l.sea && weekday !== null && JAMS.find(j => j.weekday === weekday && j.from.includes(l.from) && j.to.includes(l.to) &&
          local(l.from, t) < j.hours[1] && local(l.from, t + l.hours) > j.hours[0]);
        if (jam) flag('jam', l.to, { key: jam.key });
        t += l.hours;
        if (l.part < l.parts) return rec.stops.push(null), rec.stays.push(0);
        const id = l.to, at = local(id, t), lastOfDay = k === d.legs.length - 1, tripOver = lastOfDay && i === plan.days.length - 1;
        rec.stops.push(at);
        const w = loop && tripOver ? null : visitHours(id, day), wait = lastOfDay && !tripOver && (w && at > w.last ? 'shut' : plan.days[i + 1].morning === id || plan.days[i + 1].owed ? 'late' : '');
        rec.stays.push(tripOver || wait || POIS[id].type === 'port' ? 0 : planStay(id)); // a port is no sight: its city is a stop of its own
        if (wait) {
          rec.tomorrow = wait;
          nextMorning = id;
        } else if (w && at > w.last) {
          if (!lastOfDay) flag('late', id, { at, until: w.until, visit: w.kind });
        } else if (w && at < w.opens && !lastOfDay) {
          if (w.opens - at > 0.5) flag('early', id, { at, opens: w.opens, visit: w.kind });
          t += w.opens - at;
        }
        const rushIn = !l.sea && peak(id, t);
        if (rushIn) flag('rushIn', id, { at });
        if (lastOfDay) return at >= 22 ? flag('night', id, { at }) : undefined;
        t += planStay(id);
        if (!rushIn && !d.legs[k + 1].sea && peak(id, t)) flag('rushOut', id, { at: local(id, t) });
      });
    });
    const WEIGHT = { late: 3, jam: 2, night: 2, early: 1, rushIn: 1, rushOut: 1 };
    return { days, issues, score: issues.reduce((s, x) => s + WEIGHT[x.kind], 0) };
  }

  // Moves the stops that cause trouble a few places earlier or later when that helps more than the extra driving costs.
  function retime(opts) {
    if (opts.voyage) return calmly(opts, x => cruiseTrip(x, true));
    const plan = r => buildItinerary({ ...opts, route: r });
    const drive = p => p.days.reduce((s, d) => s + d.driveHours + d.seaHours, 0);
    let best = buildItinerary(opts), time = clock(best, opts);
    const start = drive(best), most = start + Math.max(1.5, start * 0.1);
    const cost = (p, c) => c.score + (drive(p) - start);
    for (let round = 0; round < 8 && time.score; round++) {
      let found = null;
      const last = best.route.length - 1;
      for (const id of new Set(time.issues.map(x => x.id))) {
        const from = best.route.indexOf(id);
        if (from < 1 || from >= last) continue;
        for (let to = Math.max(1, from - 5); to <= Math.min(last - 1, from + 5); to++) {
          if (to === from) continue;
          const route = [...best.route];
          route.splice(to, 0, ...route.splice(from, 1));
          const p = plan(route);
          if (drive(p) > most || p.days.length > best.days.length) continue;
          const c = clock(p, opts), v = cost(p, c);
          if (v < (found ? found.v : cost(best, time)) - 0.25) found = { p, c, v };
        }
      }
      if (!found) break;
      best = found.p;
      time = found.c;
    }
    return { ...best, extraHours: drive(best) - start };
  }

  // ---------------------------------------------------------------- roads shut for the winter
  // Which roads are open depends on the day the trip gets there, and that day on the roads. So a trip with a date is planned without the
  // roads that are shut all through it, then again without those a drive would meet on a day they are shut, until none is left. A road
  // that opens in the middle of the trip may so be left out after all; the other way round someone would stand before a closed gate.
  // The plan keeps the list (`shut`), for season() to show it by the same roads.
  // The same for opts.keepCar, the wish to bring the car across by ferry rather than fly.
  const inSeason = make => (opts, ...rest) => {
    const was = onDeck;
    onDeck = !!opts.keepCar;
    try { return seasonal(make, opts, rest); } finally { onDeck = was; }
  };
  function seasonal(make, opts, rest) {
    const start = opts.startDate && WINTER.roads.length ? utcDay(opts.startDate) : NaN;
    if (Number.isNaN(start)) return Object.assign(under([], () => make(opts, ...rest)), { shut: [] });
    const end = start + ((opts.days || 1) - 1) * DAY_MS, shutOn = (i, day) => roadSpan(WINTER.roads[i], day).shut;
    let shut = opts.days ? WINTER.roads.flatMap((r, i) => { const span = roadSpan(r, start); return span.shut && (span.allYear || span.to >= end) ? [i] : []; }) : [];
    for (;;) {
      const plan = under(shut, () => make(opts, ...rest));
      const met = plan.days.flatMap((d, k) => d.legs.flatMap(l => l.blocked ? [] : (l.over || []).filter(i => !shut.includes(i) && shutOn(i, start + k * DAY_MS))));
      if (!met.length) return Object.assign(plan, { shut });
      shut = [...new Set([...shut, ...met])];
    }
  }

  // ---------------------------------------------------------------- roads inside parks
  // A closure is stored as the yearly period from MM-DD to MM-DD, which may run over New Year.
  // Returns the period that covers this day, or else the next one.
  function roadSpan(road, day) {
    if (road.from === '01-01' && road.to === '12-31') return { shut: !road.year || new Date(day).getUTCFullYear() === road.year, allYear: true };
    const over = road.from > road.to, y = new Date(day).getUTCFullYear();
    for (const start of road.year ? [road.year] : [y - 1, y, y + 1]) {
      const from = utcDay(`${start}-${road.from}`), to = utcDay(`${start + over}-${road.to}`);
      if (day <= to) return { shut: day >= from, from, to };
    }
    return { shut: false }; // one-off work that is finished
  }
  // Google's encoded polyline format. Park roads keep five decimals, the road network four.
  const decodeLine = text => decodeAt(text, 1e5); // takes one argument, so it is safe to hand to map()
  function decodeAt(text, scale) {
    const pts = [];
    let i = 0, lat = 0, lon = 0;
    const next = () => {
      let shift = 0, value = 0, c;
      do { c = text.charCodeAt(i++) - 63; value |= (c & 31) << shift; shift += 5; } while (c >= 32);
      return value & 1 ? ~(value >> 1) : value >> 1;
    };
    while (i < text.length) pts.push([(lat += next()) / scale, (lon += next()) / scale]);
    return pts;
  }

  // True when the way from one stop to the next follows this line for about 8 km. Both come from different maps, so 1.5 km apart still counts.
  function followsRoad(from, to, line) {
    const way = roadPath(from, to), k = Math.cos(line[0][0] * Math.PI / 180) * 111.32, flat = ([lat, lon]) => [lon * k, lat * 111.32];
    const box = line.map(flat), xs = box.map(p => p[0]), ys = box.map(p => p[1]);
    const near = [Math.min(...xs) - 2, Math.min(...ys) - 2, Math.max(...xs) + 2, Math.max(...ys) + 2];
    let run = 0, last = null;
    for (const [i, p] of box.entries()) {
      if (!i) continue;
      const step = Math.hypot(p[0] - box[i - 1][0], p[1] - box[i - 1][1]);
      last ||= way.map(flat).map((q, j, all) => [all[j - 1] || q, q]).filter(([a, b]) => Math.max(a[0], b[0]) > near[0] && Math.min(a[0], b[0]) < near[2] && Math.max(a[1], b[1]) > near[1] && Math.min(a[1], b[1]) < near[3]);
      const on = last.some(([a, b]) => {
        const dx = b[0] - a[0], dy = b[1] - a[1], n = dx * dx + dy * dy, u = n ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / n)) : 0;
        return Math.hypot(p[0] - a[0] - u * dx, p[1] - a[1] - u * dy) < 1.5;
      });
      if (on && (run += step) >= 8) return true;
    }
    return false;
  }

  // True when two lines share a stretch: at least three points of one lie within 60 m of the other.
  function sharesRoad(line, other) {
    const k = Math.cos(line[0][0] * Math.PI / 180) * 111320, flat = ([lat, lon]) => [lon * k, lat * 111320];
    const b = other.map(flat);
    let near = 0;
    for (const p of line.map(flat)) {
      for (let i = 1; i < b.length; i++) {
        const dx = b[i][0] - b[i - 1][0], dy = b[i][1] - b[i - 1][1], n = dx * dx + dy * dy;
        const u = n ? Math.max(0, Math.min(1, ((p[0] - b[i - 1][0]) * dx + (p[1] - b[i - 1][1]) * dy) / n)) : 0;
        if (Math.hypot(p[0] - b[i - 1][0] - u * dx, p[1] - b[i - 1][1] - u * dy) < 60) { near++; break; }
      }
      if (near >= 3) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- choosing stops
  // A stop with nothing to see from where a car gets to in winter is not chosen for anyone while its road is shut.
  const outOfReach = id => !!WINTER.stops[id]?.skip && anyShut(WINTER.stops[id].roads);
  // Universities and cruise ports are never chosen for anyone: every list below holds cities and parks only.
  const chosenFor = p => !isExtra(p) && !p.byBoat;
  // Where the UK Foreign Office advises against all but essential travel, a stop joins a trip only if the trip already goes to that country.
  const advisedAgainst = p => ['all', 'essential'].includes(p.advisory?.level);
  function poisInStates(states) {
    const all = Object.values(POIS).filter(p => !isExtra(p));
    if (!states.length) return all;
    const set = new Set(states);
    return all.filter(p => set.has(p.state) || set.has(p.area));
  }

  function presetStops(preset) {
    return preset.ids ? [...preset.ids] : poisInStates(preset.states).filter(p => !advisedAgainst(p)).map(p => p.id);
  }

  // Ready-made trips to begin a plan with: the presets that make one journey, and routes of one country, state or region
  // with stops of their own. Those with an end go one way instead of round.
  const TOURS = Object.entries(DATA.TOURS?.trips || {}).map(([id, x]) => {
    const preset = REGION_PRESETS.find(r => r.id === id);
    return { ...x, id, preset, origin: x.origin || preset.origin, end: x.end || '', stops: x.stops || presetStops(preset), top: DATA.TOURS.top.indexOf(id) + 1 };
  });
  const tour = id => TOURS.find(x => x.id === id);

  // Places for a trip that starts somewhere new, nearest first. Those across the water count
  // only when too few can be reached by road.
  // The small places added to fill the map are left to whoever looks around; the list keeps to the better-known ones.
  function nearbyIds(originId) {
    const near = Object.values(POIS).filter(p => p.id !== originId && chosenFor(p) && !p.minor && (!advisedAgainst(p) || countryOf(p) === countryOf(POIS[originId])))
      .map(p => ({ id: p.id, d: straightMiles(POIS[originId], p) })).filter(x => x.d < 700).sort((a, b) => a.d - b.d);
    const byRoad = near.filter(x => !seaLegType(originId, x.id));
    return (byRoad.length >= 4 ? byRoad : near).slice(0, 40).map(x => x.id);
  }

  // opts: { origin, activeStates or pool (ids), safetyWeight, mixPct, flexPct }
  function autoSelect(opts) {
    const origin = POIS[opts.origin];
    const rank = p => straightMiles(origin, p) * ROAD_FACTOR
      - (opts.safetyWeight / 100) * (p.safety - 60) * 18
      - (CITY_MICRO[p.id] ? 180 : 0) + (p.minor ? 150 : 0);
    const pool = (opts.pool ? opts.pool.map(id => POIS[id])
      : poisInStates(opts.activeStates).filter(p => !advisedAgainst(p) || countryOf(p) === countryOf(origin)))
      .filter(p => p.id !== opts.origin)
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

  // Picks stops for a trip of a given length.
  // opts: { origin, end, via, days, radius, idealHours, limitHours, originPlay, safetyWeight, mixPct, only }
  // `only` lists the stops of a ready-made trip: all of them when the days allow, otherwise the best that fit, and no others.
  // A loop stays within `radius` miles of the start; a one-way trip within `radius` of the line to its end.
  // With `widest`, the radius grows up to that when the places inside it do not fill the days, but never across water.
  const DAY_STOPS = 4; // most stops in a day
  // The days a set of stops takes at this pace, none of them free.
  const wholeTrip = (opts, ids, dayStops = DAY_STOPS) => buildItinerary({ ...opts, end: opts.end || opts.origin, selectedIds: ids, days: 0, rest: false, dayStops });
  // Days over nine hours come in only where the trip cannot do without them.
  function planTrip(opts) {
    if (opts.way && !opts.avoid) opts = { ...opts, avoid: planTrip({ ...opts, way: 0 }).stops };
    const calm = Math.max(opts.idealHours, LONG_DAY);
    if (opts.limitHours > calm) {
      const plan = pickStops({ ...opts, limitHours: calm });
      if (plan.minDays <= opts.days && (opts.only || []).every(id => plan.route.includes(id))) return plan;
    }
    return pickStops(opts);
  }
  // Other trips from the same start for the same days. opts.way keeps the stops to one side: for a loop a compass bearing
  // from the start, 45 to 360, for a one-way trip 270 for the left of the line to its end and 90 for the right.
  // What the first trip visits (opts.avoid) counts for less there, or most of them would call at the same places.
  const WAY_HALF = 50, HOME_MILES = 40, SEEN_WORTH = 0.25;
  const waysFor = opts => opts.only || opts.voyage ? [] : opts.end && opts.end !== opts.origin ? [270, 90] : [360, 45, 90, 135, 180, 225, 270, 315];
  const turnOf = (a, b) => ((b.lon - a.lon + 540) % 360 + 360) % 360 - 180;
  function bearing(a, b) {
    const f = Math.PI / 180, [p, q, d] = [a.lat * f, b.lat * f, turnOf(a, b) * f];
    return (Math.atan2(Math.sin(d) * Math.cos(q), Math.cos(p) * Math.sin(q) - Math.sin(p) * Math.cos(q) * Math.cos(d)) / f + 360) % 360;
  }
  function onWay(opts) {
    const a = POIS[opts.origin], b = POIS[opts.end || opts.origin], apart = (x, y) => Math.abs((x - y + 540) % 360 - 180);
    if (!opts.way) return () => true;
    if (a === b) return p => straightMiles(a, p) < HOME_MILES || apart(bearing(a, p), opts.way) <= WAY_HALF;
    return p => (Math.sin((bearing(a, p) - bearing(a, b)) * Math.PI / 180) > 0) === (opts.way === 90) || nearLine(a, b, p, opts.radius * 0.15);
  }
  // Which way a trip goes: the bearing from the start, or for a one-way trip from the middle of its line, to the middle of its stops.
  function heading(plan, origin, end) {
    const a = POIS[origin], b = POIS[end || origin], f = Math.PI / 180, from = { lat: (a.lat + b.lat) / 2, lon: a.lon + turnOf(a, b) / 2 };
    let x = 0, y = 0;
    for (const id of plan.stops) { const p = POIS[id], d = straightMiles(from, p), at = bearing(from, p) * f; x += d * Math.sin(at); y += d * Math.cos(at); }
    return (Math.atan2(x, y) / f + 360) % 360;
  }
  // From [way, plan] pairs those worth showing: the first trip, the one chosen, and then the others with the most new places,
  // each with less than two thirds of its stops in common with any shown before it, or four fifths where that leaves next to
  // no choice. The places next to the start, which every trip may take in on its way out, count for a third.
  const SAME_TRIP = [0.66, 0.8];
  function otherWays(opts, tried, chosen = 0) {
    const first = tried.find(([way]) => !way)[1], home = POIS[opts.origin], weight = id => straightMiles(home, POIS[id]) < HOME_MILES ? 1 / 3 : 1;
    const own = plan => plan.stops.filter(id => id !== opts.via), sum = ids => ids.reduce((s, id) => s + weight(id), 0);
    const common = (a, b) => { const [x, y] = [own(a), own(b)]; return sum(x.filter(id => y.includes(id))) / (Math.min(sum(x), sum(y)) || 1); };
    const fresh = plan => own(plan).filter(id => !first.stops.includes(id)).reduce((s, id) => s + weight(id) * (POIS[id].minor ? 0.5 : 1), 0) + plan.driving;
    const kept = tried.filter(([way]) => !way || way === chosen);
    const others = tried.filter(([way, plan]) => way && way !== chosen && plan.minDays <= opts.days && own(plan).length >= Math.min(2, own(first).length) && plan.driving >= first.driving / 2);
    others.sort((a, b) => fresh(b[1]) - fresh(a[1]));
    for (const most of SAME_TRIP) if (most === SAME_TRIP[0] || kept.length < 3) for (const x of others) if (!kept.includes(x) && kept.every(y => common(x[1], y[1]) < most)) kept.push(x);
    return kept.sort((a, b) => a[0] % 360 - b[0] % 360 || a[0] - b[0]);
  }
  function pickStops(opts) {
    if (opts.only) return planWithin({ ...opts, radius: Math.max(50, ...opts.only.map(id => straightMiles(POIS[opts.origin], POIS[id]))) });
    let best = planWithin(opts);
    for (const step of [1.35, 1.8, 2.4, 3.2]) {
      if (!opts.widest || best.minDays > opts.days || best.driving >= opts.days || opts.radius * step / 1.35 >= opts.widest) break;
      const more = planWithin({ ...opts, roadOnly: true, radius: Math.min(opts.widest, Math.round(opts.radius * step / 25) * 25) });
      if (more.driving > best.driving) best = more;
    }
    return best;
  }
  function planWithin(opts) {
    const { origin, days, radius } = opts, end = opts.end || origin;
    const fixed = opts.via && opts.via !== origin && opts.via !== end ? [opts.via] : [];
    const build = (stops, spread, rest = false) => buildItinerary({ ...opts, end, selectedIds: stops, days: spread, rest, dayStops: DAY_STOPS });
    const minDays = build(fixed).days.length;
    if (minDays > days) return { stops: fixed, minDays, radius, ...build(fixed) };

    // Hours between two places, kept for this plan: a long trip asks for the same pairs millions of times.
    const memo = new Map();
    const hop = (a, b) => {
      if (a > b) [a, b] = [b, a];
      let row = memo.get(a);
      if (!row) memo.set(a, row = new Map());
      let hours = row.get(b);
      if (hours === undefined) row.set(b, hours = legInfo(a, b).hours);
      return hours;
    };
    const given = [origin, ...fixed, end], countries = new Set(given.map(id => countryOf(POIS[id])));
    const inReach = end === origin ? p => straightMiles(POIS[origin], p) <= opts.radius
      : p => given.slice(1).some((b, i) => nearLine(POIS[given[i]], POIS[b], p, opts.radius));
    // An island that takes the whole day by boat, on the boat's own timetable, is only visited when asked for.
    const near = opts.only ? opts.only.filter(id => !given.includes(id)).map(id => POIS[id]) : Object.values(POIS).filter(p => !given.includes(p.id) && chosenFor(p) && inReach(p) && !outOfReach(p.id) &&
      (p.type === 'city' ? opts.mixPct > 0 : opts.mixPct < 100) &&
      // North American borders need papers and often other insurance, so crossing one is the traveller's call
      (continentOf(p) !== 'NA' || countries.has(countryOf(p))) && (!advisedAgainst(p) || countries.has(countryOf(p))));
    const byRoad = near.filter(p => !seaLegType(origin, p.id) || !seaLegType(end, p.id)), wanted = onWay(opts);
    // The small places added to fill the map come second: they join once no better-known one fits any more.
    const all = opts.only ? near : (opts.roadOnly || byRoad.length >= 4 ? byRoad : near).filter(wanted);
    const rounds = opts.only ? [all] : [all.filter(p => !p.minor), all.filter(p => p.minor)].filter(round => round.length);
    let pool = rounds[0] || [];

    const weight = opts.safetyWeight / 100, stops = [...fixed];
    const worth = p => {
      const cities = stops.filter(id => POIS[id].type === 'city').length, short = cities < stops.length * opts.mixPct / 100;
      return (1 - weight + weight * Math.max(0.1, (p.safety - 40) / 50) + (CITY_MICRO[p.id] ? 0.15 : 0)) * ((p.type === 'city') === short ? 1.4 : 1) * (opts.avoid?.includes(p.id) ? SEEN_WORTH : 1);
    };
    const fits = plan => plan.days.length <= days;
    if (opts.only && fits(build([...stops, ...pool.map(p => p.id)]))) {
      stops.push(...pool.map(p => p.id));
      rounds[0] = pool = [];
    }
    // A loop first picks its far point, so a wider radius is a longer trip. With a must-visit place, the far point lies beyond it.
    if (end === origin) {
      const away = p => straightMiles(POIS[origin], p), via = stops.length ? POIS[stops[0]] : null;
      const round = p => hop(origin, via ? via.id : p.id) + (via ? hop(via.id, p.id) : 0) + hop(p.id, origin);
      for (const band of [0.65, 0.55, 0.45, 0.35, 0.25]) {
        if (via && opts.radius * band < away(via) * 1.1) break;
        const far = pool.filter(p => away(p) >= opts.radius * band && round(p) <= 0.75 * days * opts.idealHours && fits(build([...stops, p.id])))
          .sort((a, b) => (via ? worth(b) / round(b) - worth(a) / round(a) : 0) || worth(b) - worth(a) || away(b) - away(a))[0];
        if (!far) continue;
        stops.push(far.id);
        rounds[0] = pool.filter(p => p !== far);
        break;
      }
    }
    // Hours a drive takes at the least, without driving it: no road in the road map is more than a rounding shorter
    // than the straight line between its ends (a test checks this), so 0.9 of the line less 10 miles is always short of it.
    const lows = new Map();
    const least = (a, b) => {
      if (a > b) [a, b] = [b, a];
      const known = memo.get(a)?.get(b);
      if (known !== undefined) return known;
      let row = lows.get(a);
      if (!row) lows.set(a, row = new Map());
      let hours = row.get(b);
      if (hours === undefined) row.set(b, hours = seaLegType(a, b) ? hop(a, b) : Math.max(0, 0.9 * straightMiles(POIS[a], POIS[b]) - 10) / TOP_MPH);
      return hours;
    };
    for (pool of rounds) while (pool.length) {
      const route = optimizeRoute(stops, origin, end), legs = route.slice(1).map((b, i) => hop(route[i], b));
      // The extra hours of fitting p into the leg where it costs least. A long trip has a hundred legs and most lie far
      // from p: a leg that even at the least cannot beat the best one found is not worked out on the road map.
      const detour = p => {
        if (route.length < 2) return 2 * hop(origin, p.id);
        const low = route.map(id => least(id, p.id)), bound = i => low[i] + low[i + 1] - legs[i];
        let first = 0;
        for (let i = 1; i < legs.length; i++) if (bound(i) < bound(first)) first = i;
        let best = hop(route[first], p.id) + hop(p.id, route[first + 1]) - legs[first];
        for (let i = 0; i < legs.length; i++) {
          if (i === first || bound(i) >= best) continue;
          best = Math.min(best, hop(route[i], p.id) + hop(p.id, route[i + 1]) - legs[i]);
        }
        return best;
      };
      const ranked = pool.map(p => ({ p, v: worth(p) / (1 + detour(p)) })).sort((a, b) => b.v - a.v).map(x => x.p);
      const at = ranked.findIndex(p => fits(build([...stops, p.id])));
      if (at < 0) break;
      stops.push(ranked[at].id);
      pool = ranked.slice(at + 1); // what does not fit now never will
    }
    // Of the two ways round a loop, take the one that meets fewer closed gates and rush hours.
    const plan = build(stops, days, true), back = !opts.voyage && end === origin && stops.length > 1 && buildItinerary({ ...opts, days, dayStops: DAY_STOPS, route: [...plan.route].reverse() });
    const reverse = !!back && fits(back) && clock(back, opts).score < clock(plan, opts).score;
    return { stops, minDays, reverse, radius, ...(reverse ? back : plan) };
  }
  // Within `miles` of the straight line from a to b, and not a drive back past either end.
  function nearLine(a, b, p, miles) {
    // A quick no: a place within `miles` of the line adds at most twice that to the straight drive.
    if (straightMiles(a, p) + straightMiles(p, b) - straightMiles(a, b) > 2 * miles) return false;
    const n = Math.max(1, Math.ceil(straightMiles(a, b) / 25));
    const turn = ((b.lon - a.lon + 540) % 360 + 360) % 360 - 180; // the short way round
    for (let k = 0; k <= n; k++) {
      if (straightMiles({ lat: a.lat + (b.lat - a.lat) * k / n, lon: a.lon + turn * k / n }, p) <= miles) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- prices written in the card texts
  const MONEY = {
    US: 'USD', CA: 'CAD', MX: 'MXN', JP: 'JPY', KR: 'KRW', CN: 'CNY', TW: 'TWD', HK: 'HKD', SG: 'SGD', MY: 'MYR', TH: 'THB', VN: 'VND',
    PH: 'PHP', ID: 'IDR', KH: 'KHR', AU: 'AUD', NZ: 'NZD', GB: 'GBP', CH: 'CHF', NO: 'NOK', SE: 'SEK', DK: 'DKK', IS: 'ISK', CZ: 'CZK',
    PL: 'PLN', HU: 'HUF', RO: 'RON', BA: 'BAM', TR: 'TRY', AE: 'AED', MA: 'MAD', JO: 'JOD', EG: 'EGP', TZ: 'TZS', ZA: 'ZAR',
    AR: 'ARS', CL: 'CLP', PE: 'PEN', BR: 'BRL', BO: 'BOB', EC: 'USD',
    IN: 'INR', NP: 'NPR', LK: 'LKR', LA: 'LAK', BN: 'BND', UA: 'UAH', IL: 'ILS', RS: 'RSD', AL: 'ALL', MK: 'MKD',
    NA: 'NAD', BW: 'BWP', ZM: 'ZMW', SZ: 'SZL', LS: 'LSL', MU: 'MUR', KE: 'KES', KZ: 'KZT', SA: 'SAR', QA: 'QAR',
    FJ: 'FJD', WS: 'WST', TO: 'TOP', VU: 'VUV', NC: 'XPF', PF: 'XPF', CK: 'NZD', UY: 'UYU', CO: 'COP'
  };
  const currencyOf = p => p.id === 'macau' ? 'MOP' : MONEY[countryOf(p)] || 'EUR'; // the other countries in the data all use the euro (Bulgaria since 2026, Réunion as part of France)
  // TOP, the Tongan pa'anga, is left out: it is also the English word in titles such as "TOP 3". Its prices are read from T$ or 潘加.
  const CODES = [...new Set(Object.values(MONEY)), 'EUR', 'MOP'].filter(code => code !== 'TOP').join('|');
  const SIGNS = { 'US$': 'USD', '$US': 'USD', 'CA$': 'CAD', 'C$': 'CAD', 'A$': 'AUD', 'AU$': 'AUD', 'NZ$': 'NZD', 'HK$': 'HKD', 'NT$': 'TWD', 'S$': 'SGD', 'R$': 'BRL', 'MOP$': 'MOP', 'S/': 'PEN', RM: 'MYR', 'N$': 'NAD', 'FJ$': 'FJD', 'WS$': 'WST', 'T$': 'TOP', 'B$': 'BND', KSh: 'KES', TSh: 'TZS', '₹': 'INR', '₪': 'ILS', '₴': 'UAH', '€': 'EUR', '£': 'GBP', '₩': 'KRW', '₱': 'PHP', '฿': 'THB', '₺': 'TRY', '₫': 'VND', 'zł': 'PLN', 'Kč': 'CZK', Ft: 'HUF' };
  const WORDS = [[/^美[元金]/, 'USD'], [/^[歐欧]元/, 'EUR'], [/^日[圓圆元]/, 'JPY'], [/^[韓韩][元圜]/, 'KRW'], [/^英[鎊镑]/, 'GBP'], [/^澳[元幣币]/, 'AUD'], [/^[紐纽][元幣币]/, 'NZD'], [/^加[元幣币]/, 'CAD'],
    [/^港[元幣币]/, 'HKD'], [/^澳[門门][元幣币]/, 'MOP'], [/^新?[台臺][幣币]/, 'TWD'], [/^人民[幣币]/, 'CNY'], [/^(瑞士)?法郎|^瑞郎/, 'CHF'], [/^[茲兹][羅罗]提/, 'PLN'], [/^列伊/, 'RON'], [/^福林/, 'HUF'], [/^泰[銖铢]/, 'THB'], [/^里拉/, 'TRY'],
    [/^瑞典克朗/, 'SEK'], [/^挪威克朗/, 'NOK'], [/^丹[麥麦]克朗/, 'DKK'], [/^捷克克朗/, 'CZK'], [/^冰[島岛]克朗/, 'ISK'],
    [/^印度[盧卢]比/, 'INR'], [/^尼泊[爾尔][盧卢]比/, 'NPR'], [/^斯里[蘭兰]卡[盧卢]比/, 'LKR'], [/^(模里西斯|毛里求斯)[盧卢]比/, 'MUR'], [/^新?[謝谢]克[爾尔]/, 'ILS'], [/^格里夫[納纳]/, 'UAH'],
    [/^(肯[亞尼]亞?|肯尼亚)先令/, 'KES'], [/^(坦尚尼亞|坦桑尼亚)先令/, 'TZS'], [/^[蘭兰]特/, 'ZAR'], [/^[納纳]米比[亞亚]元/, 'NAD'], [/^普拉/, 'BWP'], [/^克瓦查/, 'ZMW'], [/^里[蘭兰]吉尼/, 'SZL'], [/^洛蒂/, 'LSL'],
    [/^基普/, 'LAK'], [/^(汶[萊莱]|文莱)元/, 'BND'], [/^斐[濟济]元/, 'FJD'], [/^塔拉/, 'WST'], [/^潘加/, 'TOP'], [/^瓦[圖图]/, 'VUV'], [/^太平洋法郎/, 'XPF'], [/^列克/, 'ALL'], [/^代[納纳][爾尔]/, 'MKD']];
  // Names shared by several countries mean the money of the country the card is about.
  const LOCAL = [[/^克朗|^kr/, /SEK|NOK|DKK|CZK|ISK/], [/^[披比]索/, /MXN|PHP|ARS|CLP|COP|UYU/], [/^[盧卢]比|^Rs/, /INR|NPR|LKR|MUR/], [/^先令/, /KES|TZS/], [/^第[納纳][爾尔]/, /JOD|RSD|MKD/], [/^迪拉姆/, /AED|MAD/], [/^元/, /CNY|TWD|HKD|MOP/], [/^[圓圆]/, /JPY/], [/^¥/, /JPY|CNY/], [/^R$/, /ZAR/]];
  const DOLLARS = /USD|CAD|AUD|NZD|HKD|SGD|TWD|NAD|BND|FJD|WST|TOP/;
  const PRICE = (() => {
    const n = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s?([萬万億亿])?`, to = String.raw`\s?(?:[–~～-]|至|到)\s?`;
    const before = String.raw`(?:${CODES})\s?\$?|(?:US|CA|C|AU|A|NZ|HK|NT|S|R|MOP|N|FJ|WS|T|B)\$|S\/|RM|KSh|TSh|Rs\.?|R(?=\s?\d)|[$€£¥₩₱฿₺₫₹₪₴]`;
    const after = String.raw`美[元金]|[歐欧日韓韩澳紐纽加港]元|[日][圓圆]|[韓韩]圜|英[鎊镑]|[澳紐纽加港][幣币]|澳[門门][元幣币]|新?[台臺][幣币]|人民[幣币]|(?:瑞士)?法郎|瑞郎|(?:瑞典|挪威|丹[麥麦]|捷克|冰[島岛])?克朗|[茲兹][羅罗]提|列伊|福林|[披比]索|泰[銖铢]|里拉|迪拉姆|(?:印度|尼泊[爾尔]|斯里[蘭兰]卡|模里西斯|毛里求斯)?[盧卢]比|新?[謝谢]克[爾尔]|格里夫[納纳]|(?:肯亞|肯尼亚|坦尚尼亞|坦桑尼亚)?先令|[蘭兰]特|[納纳]米比[亞亚]元|普拉|克瓦查|里[蘭兰]吉尼|洛蒂|基普|(?:汶[萊莱]|文莱)元|斐[濟济]元|塔拉|潘加|瓦[圖图]|太平洋法郎|列克|[代第][納纳][爾尔]|元(?![旦宵月素件])|[圓圆](?![形頂顶環环柱弧窗拱丘山])|(?:${CODES})(?![A-Za-z])|US\$|\$US|[€£]|\$(?!\d)|zł|Kč|Ft(?![A-Za-z])|kr(?![A-Za-z])`;
    return new RegExp(String.raw`(?<![A-Za-z$])(${before})\s?${n}(?:${to}(?:${before})?\s?${n}(?![\d:：月年日時时點点]|\/\d))?\+?|(?<![\d.,/:$€£¥A-Za-z])${n}(?:${to}${n})?\s?(${after})`, 'g');
  })();
  const amount = (n, unit) => +n.replace(/,/g, '') * (!unit ? 1 : /[萬万]/.test(unit) ? 1e4 : 1e8);
  // [{ end, code, low, high }]: where each price ends, its currency and amount. What cannot be told apart is left out.
  function findPrices(text, local) {
    const found = [];
    for (const m of text.matchAll(PRICE)) {
      const [, pre, a, au, b, bu, c, cu, d, du, suf] = m, sign = (pre || suf).replace(/\s/g, '');
      let code = SIGNS[sign] || (sign.match(new RegExp(`^(${CODES})\\$?$`)) || [])[1] || WORDS.find(([w]) => w.test(sign))?.[1];
      if (!code && sign === '$') {
        // A bare dollar follows a named one in the same text, or else the country's own.
        const named = text.match(/(US|CA|AU|A|NZ|HK|NT)\$|(CAD|AUD|NZD|USD) ?\$/);
        code = named ? SIGNS[`${named[1]}$`] || named[2] : DOLLARS.test(local) ? local : /MXN|ARS|CLP|COP|UYU/.test(local) ? null : 'USD'; // the peso is written $ as well
      }
      code ||= LOCAL.some(([w, ok]) => w.test(sign) && ok.test(local)) ? local : null;
      if (!code) continue;
      const lowText = a || c, highText = b || d, highUnit = bu || du;
      const low = amount(lowText, au || cu || (highText && highUnit)), high = highText ? amount(highText, highUnit) : low;
      if (low || high) found.push({ end: m.index + m[0].length, code, low: Math.min(low, high), high: Math.max(low, high) });
    }
    return found;
  }

  // Colour of a station's own score. The standard leaves 40-44 and 70-79 undefined;
  // both are read the cautious way. Zones always use the tier stored in the data.
  function scoreTier(score) {
    return score >= 80 ? 'safe' : score >= 45 ? 'warn' : 'danger';
  }

  // ---------------------------------------------------------------- what the trip costs
  // Fuel by country, tickets by stop, tolls by country and by the days spent there. Every amount keeps its own currency,
  // and whatever has no known price is named instead of being left out in silence.
  const COSTS = DATA.COSTS || { fuel: {}, tolls: {}, tickets: {}, areas: {}, crossings: [] }, FEES = DATA.PASSES || { stops: {}, atb: {} }, KM = 1.609344;
  const LODGING = DATA.LODGING || { rates: [], stops: {}, rest: {}, camps: {}, levels: [1, 1, 1] };
  // The price of a ticket on a day. Without a date it is the dearest season's; null when that month has no known price.
  function priceOn(spec, day) {
    if (!Array.isArray(spec)) return spec;
    if (day === null) return Math.max(...spec.map(x => x.at(-1)));
    const month = new Date(day).getUTCMonth() + 1, dated = spec.filter(x => typeof x[0] === 'string' && Date.parse(x[0]) <= day).at(-1);
    if (dated) return dated[1];
    const row = spec.find(x => x.length === 3 && (x[0] <= x[1] ? month >= x[0] && month <= x[1] : month >= x[0] || month <= x[1])) || spec.find(x => x.length === 1);
    return row ? row.at(-1) : null;
  }
  // Miles of one drive, or of one day's part of it, in each country it runs through. `quay`: the piece of a crossing it is.
  function milesByLand({ quay, ...l }) {
    if (quay) { const lands = driveLands(quay), at = quay.from.port ? 0 : -1; return milesByLand(l).map(([code, miles]) => [lands.includes(code) ? code : lands.at(at), miles]); }
    if (l.from === l.to) return [[countryAt(POIS[l.from]), l.miles]];
    const list = landsBetween(l.from, l.to), known = new Map(roadBetween(l.from, l.to)?.lands || []);
    let shares = list.map(code => [code, known.get(code) || 0]);
    if (!shares.some(([, d]) => d)) shares = list.map(code => [code, 1]); // no road known: an even split
    const all = shares.reduce((s, [, d]) => s + d, 0), out = [];
    let at = 0;
    for (const [code, d] of shares) {
      const a = Math.max(at / all, l.fracFrom), b = Math.min((at + d) / all, l.fracTo);
      if (b > a) out.push([code, l.miles * (b - a) / (l.fracTo - l.fracFrom)]);
      at += d;
    }
    return out;
  }
  // How much of a drive in each country is on expressways. The roads of East Asia tell it by their number: E and C in Japan,
  // KR:E in South Korea, TW:F in Taiwan, G and S with one, two or four digits in China (three are ordinary roads). Those
  // without a number are expressways where they are as fast as one. For the other road map
  // addRoads reads the split from the minutes it was drawn with.
  const EXPRESSWAY = /^(E\d|C\d|CA$|KR:E|TW:F|[GS](\d{1,2}|\d{4})$)/;
  function expressways(aId, bId) {
    const best = ways(aId, [countryOf(POIS[aId]), countryOf(POIS[bId])], bId), all = {}, fast = {};
    for (let at = bId; at !== aId && best.has(at); at = best.get(at).from) {
      const { miles, minutes, through, land, name, timed, fast: share } = best.get(at).edge;
      if (!miles) continue;
      const part = timed ? +(name ? EXPRESSWAY.test(name) : miles * 60 > minutes * (land === 'JP' ? 43 : 53)) : share;
      for (const [code, d] of through) { all[code] = (all[code] || 0) + d; fast[code] = (fast[code] || 0) + d * part; }
    }
    return code => all[code] ? fast[code] / all[code] : 1;
  }
  // Miles from a point to a straight piece of road, good enough for the few miles that matter here.
  function milesToSegment([lat, lon], [aLat, aLon], [bLat, bLon]) {
    const k = Math.cos(lat * Math.PI / 180), x = (bLon - aLon) * k, y = bLat - aLat, px = (lon - aLon) * k, py = lat - aLat;
    const f = Math.max(0, Math.min(1, (px * x + py * y) / (x * x + y * y || 1)));
    return Math.hypot(px - f * x, py - f * y) * 69.05;
  }
  // The cheapest set of vignettes for the days (numbers, ascending) on which a country's roads are used.
  function cheapestPasses(days, passes) {
    const best = [{ cost: 0, used: [] }];
    days.forEach((day, i) => {
      best.push(passes.map(p => {
        const before = best[days.filter((d, k) => k <= i && d <= day - p.days).length];
        return { cost: before.cost + p.price, used: [...before.used, p.days] };
      }).reduce((a, b) => b.cost < a.cost ? b : a));
    });
    return best[days.length];
  }
  // Every night of a trip but those on board a ship, which are paid with the cruise: the day it ends, the stop, and the
  // country. A drive cut in two is spent somewhere on the way, so it has no stop. After the last day the trip is over.
  function nightsOf(plan) {
    return plan.days.slice(0, -1).flatMap((d, day) => {
      const last = d.legs.at(-1), id = d.stay || (last ? last.part === last.parts && last.to : d.ashore);
      if (d.cruise || !last && !id) return [];
      return [{ day, id: id || '', land: countryAt(POIS[id || (last.part * 2 < last.parts ? last.from : last.to)]) }];
    });
  }
  // What a night costs around a stop, [currency, price, true if no average is published and it is a rough estimate]: a double room, or for `rv` a pitch for a motorhome. `day` picks
  // the month where prices change with the seasons; without it, the mean of the year. Null where nothing is known.
  function nightPrice({ id, land }, rv, day = null) {
    const [cur, p, rough] = (rv ? LODGING.camps[land] : LODGING.rates[LODGING.stops[id] ?? LODGING.rest[land]]) || [];
    return !cur ? null : [cur, !Array.isArray(p) ? p : day === null ? p.reduce((a, b) => a + b, 0) / 12 : p[new Date(day).getUTCMonth()], !!rough];
  }
  // What a party pays one way for itself and its car or motorhome, or null where a part of the fare is not known.
  function partyFare(l, f, people, rv) {
    const vehicle = !l.car ? 0 : rv ? f?.rv : f?.car, paying = Math.max(0, people - (l.car && f?.driver ? 1 : 0));
    return !f || vehicle === undefined || paying && f.person === undefined ? null : (paying && f.person * paying) + vehicle;
  }
  // opts: { people, usHome, litres (per 100 km), diesel, own: { CC: price per litre }, tollRoads, rv, dated, clock,
  //   ferries: { "port-port" or "rv_port-port": what the party pays one way },
  //   beds: { rooms, level (0 to 2), own: { CC or rv_CC: price of a night } } or null to leave the nights out }
  function tripCosts(plan, opts) {
    const people = opts.people, sums = {}, boats = new Map(), fuel = new Map(), roads = new Map(), crossed = [], left = { sea: 0, fuel: [], toll: [], tickets: [], beds: [] };
    const add = (cur, n) => { if (n) sums[cur] = (sums[cur] || 0) + n; };
    const moneyIn = code => COSTS.fuel[code]?.cur || COSTS.tolls[code]?.cur || (code === 'MO' ? 'MOP' : MONEY[code] || 'EUR');
    const pump = (code, ends) => {
      if (opts.own?.[code] > 0) return opts.own[code];
      const f = COSTS.fuel[code], kind = opts.diesel ? 'diesel' : 'petrol';
      const near = ends.map(id => countryAt(POIS[id]) === code && f?.regions?.[COSTS.areas[POIS[id].state]]?.[kind]).filter(Boolean);
      return near.length ? near.reduce((a, b) => a + b, 0) / near.length : f?.[kind] || null;
    };
    plan.days.forEach((d, i) => d.legs.forEach(l => {
      if ((l.sea && !l.way || l.boats) && l.part === 1) left.sea++; // fares are not known, nor are those of a short car ferry on the way
      if (l.sea && !l.way) return;
      for (const x of l.way || []) if (!x.road) boats.set(x.line, (boats.get(x.line) || 0) + 1);
      const roadsOf = l.way ? l.way.filter(x => x.road).map(x => ({ from: x.stops[0], to: x.stops[1], miles: x.miles, fracFrom: x.f0, fracTo: x.f1, part: x.f0 ? 2 : 1, quay: x })) : [l];
      for (const l of roadsOf) {
        const onExpressway = l.from === l.to ? () => 0 : expressways(l.from, l.to);
        for (const [code, miles] of milesByLand(l)) {
          const f = fuel.get(code) || { code, cur: moneyIn(code), miles: 0, litres: 0, cost: 0 }, litres = miles * KM * opts.litres / 100, price = pump(code, [l.from, l.to]);
          f.miles += miles;
          f.litres += litres;
          if (price) f.cost += litres * price; else f.unknown = true;
          fuel.set(code, f);
          const r = roads.get(code) || { days: new Map(), drives: 0 };
          // `wide`: the road map is older than the country's motorways, so the share there is of the whole drive.
          const part = COSTS.tolls[code]?.wide ? 1 : onExpressway(code);
          r.days.set(i, (r.days.get(i) || 0) + miles * KM * part);
          if (part > 0.2) r.drives++; // each entry has its fixed charge
          roads.set(code, r);
        }
        if (l.part === 1 && l.from !== l.to && opts.tollRoads && roadBetween(l.from, l.to)) {
          const line = l.quay ? crossingPaths([{ ...l.quay, f0: 0, f1: 1 }])[0].pts : roadPath(l.from, l.to);
          for (const x of COSTS.crossings) if (line.some((p, k) => k && milesToSegment([x.lat, x.lon], line[k - 1], p) <= x.within)) crossed.push(x);
        }
      }
    }));
    // The ferries: a ticket for everyone and one for the car or the motorhome.
    const ferries = [...boats].map(([line, times]) => {
      const l = FERRIES.lines[line], f = l.fare, key = `${opts.rv ? 'rv_' : ''}${l.a}-${l.b}`, cur = f?.cur || moneyIn(countryOf(POIS[FERRIES.ports[l.a].near]));
      const usual = partyFare(l, f, people, opts.rv), one = opts.ferries?.[key] > 0 ? opts.ferries[key] : usual;
      if (one === null) { left.sea += times; return { line, key, times, cur, unknown: true }; }
      add(cur, one * times);
      return { line, key, times, cur, usual, one, cost: one * times };
    });
    for (const f of fuel.values()) f.unknown ? left.fuel.push(f.code) : add(f.cur, f.cost);

    const tolls = [];
    if (opts.tollRoads) {
      for (const [code, r] of roads) {
        const c = COSTS.tolls[code], days = [...r.days.keys()].sort((a, b) => a - b);
        if (!c) continue;
        const planned = c.planned && opts.dated && opts.clock.days[days.at(-1)].day >= Date.parse(c.planned);
        if (c.unknown || planned) left.toll.push(code);
        if (c.passes) { const { cost, used } = cheapestPasses(days, c.passes); tolls.push({ code, cur: c.cur, cost, passes: used }); }
        if (c.perKm) {
          const km = [...r.days.values()].reduce((s, d) => s + Math.max(0, d * c.share - (c.freeKm || 0)), 0);
          const cost = (km * c.perKm + (c.fixed || 0) * r.drives) * (opts.rv ? c.rv || 1 : 1);
          if (cost) tolls.push({ code, cur: c.cur, cost, km });
        }
      }
      for (const x of new Set(crossed)) tolls.push({ crossing: x, times: crossed.filter(y => y === x).length, cur: x.cur, cost: x.price * crossed.filter(y => y === x).length });
    }
    // New Zealand taxes diesel by the kilometre instead of at the pump, whichever roads are taken.
    if (opts.diesel) for (const f of fuel.values()) {
      const tax = COSTS.tolls[f.code]?.dieselKm;
      if (tax) tolls.push({ code: f.code, cur: f.cur, cost: f.miles * KM * tax, km: f.miles * KM, diesel: true });
    }
    for (const x of tolls) add(x.cur, x.cost);

    // Every stop that is visited: the start only counts when a day is kept for it.
    const visits = new Map(), seen = new Set(), scanned = new Set(), tickets = [], us = [], scan = [];
    plan.days.forEach((d, i) => {
      const at = id => { const v = visits.get(id) || { day: opts.dated ? opts.clock.days[i].day : null, on: [] }; v.on.push(i); visits.set(id, v); };
      if (d.stay) at(d.stay);
      for (const l of d.legs) if (l.part === l.parts && l.to !== plan.route[0] && POIS[l.to].type !== 'port') at(l.to);
    });
    for (const [id, { day, on }] of visits) {
      const x = COSTS.tickets[id], fee = FEES.stops[id];
      if (fee?.atb === 'yes' && (fee.car || fee.person)) {
        const park = `us ${fee.park || id}`;
        if (seen.has(park)) { tickets.push({ id, same: true }); continue; } // Sequoia and Kings Canyon share one fee
        seen.add(park);
        us.push({ id, cost: (fee.car || fee.person * people) + (opts.usHome ? 0 : (fee.nonresident || 0) * people) });
      }
      if (!x) { if (us.at(-1)?.id !== id) left.tickets.push(id); continue; }
      if (seen.has(x.with || id)) { tickets.push({ id, same: true }); continue; }
      seen.add(x.with || id);
      const p = priceOn(x.p ?? 0, day), c = priceOn(x.c ?? 0, day), cur = x.cur || currencyOf(POIS[id]), times = x.day ? on.length : 1;
      if (p === null || c === null) { left.tickets.push(id); continue; }
      // A day's fee is good for every national park of that day.
      if (x.scan) scan.push({ id, cur, cost: on.filter(i => !scanned.has(i)).map(i => scanned.add(i)).length * (people > 1 ? Math.min(p * people, x.g) : p) });
      const cost = (x.scan ? 0 : p * people * times) + c * times;
      if (cost || !x.scan) tickets.push({ id, cur, cost, label: x.label, url: x.url, days: times });
    }
    // One annual pass for the car, when it costs less than paying at every gate.
    const pass = (list, price, cur, key) => {
      const sum = list.reduce((s, x) => s + x.cost, 0);
      if (sum > price) tickets.push({ pass: key, cur, cost: price, instead: sum, stops: list.map(x => x.id) });
      else for (const x of list) tickets.push({ cur, ...x });
    };
    pass(us, FEES.atb[opts.usHome ? 'resident' : 'nonresident'], 'USD', 'atb');
    pass(scan, people > 1 ? Math.min(COSTS.scanGroup, COSTS.scanAdult * people) : COSTS.scanAdult, 'CAD', 'parkscan');
    for (const x of tickets) if (x.cost) add(x.cur, x.cost);

    // The nights, by country: a room for every two people, or one pitch however many they are.
    const beds = new Map(), stay = opts.beds, many = opts.rv ? 1 : stay?.rooms || Math.ceil(people / 2);
    if (stay) for (const n of nightsOf(plan)) {
      const code = n.land, key = opts.rv ? `rv_${code}` : code, known = nightPrice(n, opts.rv, opts.dated ? opts.clock.days[n.day].day : null);
      const b = beds.get(code) || { code, key, cur: known?.[0] || moneyIn(code), nights: 0, many, cost: 0 }, usual = known && known[1] * (opts.rv ? 1 : LODGING.levels[stay.level ?? 1]);
      b.nights++;
      if (known?.[2] && !stay.own?.[key]) b.rough = true;
      if (stay.own?.[key] || usual) b.cost += (stay.own?.[key] || usual) * many; else b.unknown = true;
      beds.set(code, b);
    }
    for (const b of beds.values()) b.unknown ? left.beds.push(b.code) : add(b.cur, b.cost);
    return { sums, ferries, fuel: [...fuel.values()], tolls, tickets, beds: [...beds.values()], left };
  }

  return {
    REGION_PRESETS, continentOf, countryOf, countryAt, landsBetween, isInMainlandChina, wgs84ToGcj02, straightMiles, seaLegType,
    legInfo, crossingPaths, deckHours, partyFare, keepCar: on => { onDeck = !!on; }, crowMph, corridor, roadBetween, roadPath, slicePath, seaPaths, cruisePaths, optimizeRoute, buildItinerary: inSeason(buildItinerary), planTrip: inSeason(planTrip), waysFor, otherWays, heading, bearing, wholeTrip: inSeason(wholeTrip), TOURS, tour, clock, retime: inSeason(retime), season, WINTER, reverseHwy, visitHours, sunTime, zoneOffset, planStay, roadSpan, decodeLine, sharesRoad, followsRoad, poisInStates,
    presetStops, nearbyIds, autoSelect, scoreTier, currencyOf, findPrices, tripCosts, nightsOf, nightPrice, priceOn, cheapestPasses, milesByLand, airportsOf, hopBetween
  };
}
