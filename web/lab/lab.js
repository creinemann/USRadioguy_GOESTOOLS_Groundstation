/*
 * USRadioguy Lab layout (Nov 2026)
 * A new front end for Vitality GOES. Reads the same data as the main site:
 *   ../dataHandler.php      product list, image lists, weather
 *   img.php                 resized copies of any image (fast loading)
 *   ../station_stats.php    live receiver stats (config/station.ini)
 *   lab-config.js           satellites/products on the Overview page
 *   ../videos/*.mp4         the 24-hour loops
 */
(function () {
'use strict';

// ------------------------------------------------------------------ setup
// Satellites and products shown on the Overview page come from lab-config.js;
// receivers come from config/station.ini (window.STATION, set by index.php).
var SATS = window.LAB_SATS || {};
var RECEIVERS = ((window.STATION && window.STATION.receivers) || []).map(function (r) { return { id: r.id, sat: r.sat, where: r.where }; });
var CREDIT = (window.STATION && window.STATION.credit) || '';

var API = {
	preload: '../dataHandler.php?type=preload',
	meta: function (id, sub) { return '../dataHandler.php?type=metadata&id=' + enc(id) + '&subid=' + enc(sub); },
	img: function (id, sub, w, t) { return 'img.php?id=' + enc(id) + '&subid=' + enc(sub) + '&w=' + w + (t ? '&t=' + t : ''); },
	orig: function (id, sub, t) { return '../dataHandler.php?type=data&id=' + enc(id) + '&subid=' + enc(sub) + (t ? '&timestamp=' + t : ''); },
	// ?b= changes after a space weather download, so the browser fetches new loops
	video: function (v) { var b = ''; try { b = localStorage.getItem('labVideoBust') || ''; } catch (e) {} return '../videos/' + encodeURIComponent(v) + (b ? '?b=' + b : ''); },
	weather: '../dataHandler.php?type=weatherJSON',
	stats: function (part, st) { return '../station_stats.php?part=' + part + (st ? '&st=' + st : ''); }
};

var main = document.getElementById('main');
var config = null;          // Vitality's product list (preload)
var timers = [];            // cleared on every page change
var state = { sat: Object.keys(SATS)[0] || '', product: 0 };

function enc(s) { return encodeURIComponent(s); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]; }); }
function getJSON(url) { return fetch(url, { cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
function every(ms, fn) { fn(); timers.push(setInterval(fn, ms)); }
function fmt(v, d) { return v == null || isNaN(v) ? '–' : Number(v).toFixed(d || 0); }
function el(html) { var t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstChild; }
// small per-browser settings (localStorage can be missing or full; then nothing is remembered)
function labPref(k, v) { try { if (v === undefined) return localStorage.getItem('lab.' + k); localStorage.setItem('lab.' + k, v); } catch (e) { return null; } }
function item(id, sub) { return config && config.categories[id] && config.categories[id].data[sub]; }

var timeFmt = new Intl.DateTimeFormat([], { hour: 'numeric', minute: '2-digit' });
var dayTimeFmt = new Intl.DateTimeFormat([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
function ago(ts)
{
	var m = Math.round((Date.now() / 1000 - ts) / 60);
	if (m < 1) return 'just now';
	if (m < 60) return m + ' min ago';
	var h = Math.floor(m / 60);
	return h + (h == 1 ? ' hour' : ' hours') + ' ago';
}
function when(ts) { var d = new Date(ts * 1000); return (new Date().toDateString() == d.toDateString() ? timeFmt : dayTimeFmt).format(d); }

// ------------------------------------------------------------------ clocks
function tickClocks()
{
	var now = new Date();
	document.getElementById('clockUtc').textContent = now.toISOString().substr(11, 8);
	document.getElementById('clockLocal').textContent = timeFmt.format(now);
}
tickClocks(); setInterval(tickClocks, 1000);

// ------------------------------------------------------------------ the plate (Earth in a measurement ring)
function plateRing()
{
	var s = '<svg class="ring" viewBox="0 0 100 100" aria-hidden="true">';
	s += '<circle class="r draw" cx="50" cy="50" r="46.5"/><circle class="r" cx="50" cy="50" r="49"/>';
	for (var a = 0; a < 360; a += 5)
	{
		var major = a % 30 == 0, r1 = 46.5, r2 = major ? 49 : 47.8;
		var rad = (a - 90) * Math.PI / 180;
		s += '<line class="tick' + (major ? ' major' : '') + '" x1="' + (50 + r1 * Math.cos(rad)).toFixed(2) + '" y1="' + (50 + r1 * Math.sin(rad)).toFixed(2) +
			'" x2="' + (50 + r2 * Math.cos(rad)).toFixed(2) + '" y2="' + (50 + r2 * Math.sin(rad)).toFixed(2) + '"/>';
		if (major && a % 90 != 0)
		{
			var tr = 51.6;
			s += '<text x="' + (50 + tr * Math.cos(rad)).toFixed(2) + '" y="' + (50 + tr * Math.sin(rad) + .8).toFixed(2) + '" text-anchor="middle">' + a + '°</text>';
		}
	}
	return s + '</svg>';
}

// a still image or a loop inside a frame; returns a small controller
function imageStage(frame, opts)
{
	var current = null, token = 0;
	function swap(node)
	{
		frame.appendChild(node);
		requestAnimationFrame(function () { node.classList.add('show'); });
		if (current && current !== node) { var old = current; setTimeout(function () { old.remove(); }, 550); }
		current = node;
		var l = frame.querySelector('.loading'); if (l) l.remove();
	}
	return {
		show: function (src, alt)
		{
			var my = ++token, img = new Image();
			img.alt = alt || ''; img.decoding = 'async';
			img.onload = function () { if (my == token) swap(img); };
			img.onerror = function () { if (my == token && !current) frame.insertAdjacentHTML('beforeend', '<span class="loading">No image available</span>'); };
			img.src = src;
		},
		play: function (src, onFail, controls)
		{
			var my = ++token, v = document.createElement('video');
			v.controls = !!controls;
			v.muted = true; v.loop = true; v.autoplay = true; v.playsInline = true; v.setAttribute('aria-label', '24-hour loop');
			v.oncanplay = function () { if (my == token) swap(v); };
			v.onerror = function () { if (my == token && onFail) onFail(); };
			v.src = src;
			v.play().catch(function () {});
		},
		isVideo: function () { return current && current.tagName == 'VIDEO'; }
	};
}

// a row of ticks you can scrub through; one tick per image
function timeline(container, frames, onPick)
{
	var idx = frames.length - 1;
	var first = frames[0], last = frames[frames.length - 1];
	container.innerHTML =
		'<div class="timeline-head"><span class="when"></span><span class="muted ago"></span></div>' +
		'<div class="track" tabindex="0" role="slider" aria-label="Image time" aria-valuemin="0" aria-valuemax="' + (frames.length - 1) + '">' +
			'<div class="ticks">' + frames.map(function () { return '<i></i>'; }).join('') + '</div>' +
		'</div>' +
		'<div class="track-hours muted" style="display:flex;justify-content:space-between;font-size:12px">' +
			'<span>' + esc(when(first.timestamp)) + '</span><span>' + frames.length + ' images</span><span>' + esc(when(last.timestamp)) + '</span></div>';
	var track = container.querySelector('.track'), ticks = track.querySelectorAll('i');
	function set(i, final)
	{
		idx = Math.max(0, Math.min(frames.length - 1, i));
		ticks.forEach(function (t, n) { t.classList.toggle('on', n == idx); });
		container.querySelector('.when').textContent = (idx == frames.length - 1 ? 'Latest, ' : '') + when(frames[idx].timestamp);
		container.querySelector('.ago').textContent = ago(frames[idx].timestamp);
		track.setAttribute('aria-valuenow', idx);
		track.setAttribute('aria-valuetext', when(frames[idx].timestamp));
		onPick(frames[idx], final);
	}
	function fromX(x) { var r = track.getBoundingClientRect(); return Math.round((x - r.left) / r.width * (frames.length - 1)); }
	var dragging = false;
	track.addEventListener('pointerdown', function (e) { dragging = true; track.setPointerCapture(e.pointerId); set(fromX(e.clientX), false); });
	track.addEventListener('pointermove', function (e) { if (dragging) { var i = fromX(e.clientX); if (i != idx) set(i, false); } });
	track.addEventListener('pointerup', function () { if (dragging) { dragging = false; set(idx, true); } });
	track.addEventListener('keydown', function (e)
	{
		var d = { ArrowLeft: -1, ArrowRight: 1, Home: -1e9, End: 1e9 }[e.key];
		if (d != null) { e.preventDefault(); set(idx + d, true); }
	});
	set(idx, true);
	return { markLoaded: function (i) { if (ticks[i]) ticks[i].classList.add('loaded'); } };
}

// ------------------------------------------------------------------ OVERVIEW
function renderOverview()
{
	main.innerHTML =
	'<section class="hero">' +
		'<div class="hero-copy">' +
			'<h1 class="display" id="heroTitle"></h1>' +
			'<p class="lede" id="heroLede"></p>' +
			'<div class="sat-row"><div class="seg" role="group" aria-label="Satellite">' +
				Object.keys(SATS).map(function (k) { return '<button type="button" data-sat="' + esc(k) + '">' + esc(SATS[k].tab || SATS[k].name) + '</button>'; }).join('') + '</div>' +
				'<div class="wx-alerts compact" id="wxAlerts"></div><div class="wx-alerts compact skip-alerts" id="skipAlerts"></div></div>' +
			'<div class="chips" role="group" aria-label="Product" id="heroChips"></div>' +
			'<div class="timeline" id="heroTimeline"></div>' +
			'<div class="hero-actions" id="heroActions"></div>' +
			'<p class="status-line" id="heroStatus"><span class="dot"></span><span>Checking the receiver…</span></p>' +
			'<div class="hero-rx" id="heroRx"></div>' +
		'</div>' +
		'<figure class="plate intro" style="margin:0">' +
			'<div class="disk" id="heroDisk"><span class="loading">Loading the latest image…</span></div>' + plateRing() +
			'<figcaption class="annot tl" id="annotTl"></figcaption><div class="annot br" id="annotBr"></div>' +
		'</figure>' +
	'</section>' +
	'<div class="now">' +
		'<section aria-labelledby="nWx"><h2 class="h3" id="nWx">Weather now</h2><div id="nowWx"><p class="caption">Reading the latest observation…</p></div></section>' +
		'<section aria-labelledby="nRadar"><h2 class="h3" id="nRadar">Radar, last 24 hours</h2><div class="media" id="nowRadar"></div><p class="caption">' + esc(radarCaption()) + ', received over EMWIN.</p></section>' +
		'<section aria-labelledby="nRx"><h2 class="h3" id="nRx">Receivers</h2><div id="nowRx"></div><p class="caption"><a href="#/receivers">Signal details</a></p></section>' +
		'<section aria-labelledby="nSun"><h2 class="h3" id="nSun">The Sun</h2><div class="sun" id="nowSun"></div><p class="caption" id="nowSunCap"></p></section>' +
	'</div>';

	main.querySelectorAll('[data-sat]').forEach(function (b) {
		b.addEventListener('click', function () { state.sat = b.dataset.sat; state.product = 0; drawHero(); });
	});
	drawHero();
	nowWeather(); nowRadar(); nowSun();
	every(10000, nowReceivers);
	every(120000, wxAlerts);
	every(300000, skipAlerts);
}

var heroStage = null;
function drawHero()
{
	var sat = SATS[state.sat];
	if (!sat || !sat.products || !sat.products.length) { document.getElementById('heroTitle').textContent = 'No satellites set up yet'; document.getElementById('heroLede').textContent = 'Edit lab/lab-config.js to choose the satellites and products shown here.'; return; }
	var prod = sat.products[state.product], sub = prod[0], it = item('abi', sub) || {};
	main.querySelectorAll('[data-sat]').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.sat == state.sat); });
	document.getElementById('heroTitle').textContent = 'Earth from ' + sat.lon;
	document.getElementById('heroLede').textContent = sat.name + ' watches ' + sat.region + ' from 35,786 km up. ' + (sat.via || CREDIT);
	var chips = document.getElementById('heroChips');
	chips.innerHTML = sat.products.map(function (p, i) { return '<button type="button" aria-pressed="' + (i == state.product) + '" data-i="' + i + '">' + esc(p[1]) + '</button>'; }).join('');
	chips.querySelectorAll('button').forEach(function (b) { b.addEventListener('click', function () { state.product = +b.dataset.i; drawHero(); }); });

	var disk = document.getElementById('heroDisk');
	disk.innerHTML = '<span class="loading">Loading the latest image…</span>';
	heroStage = imageStage(disk);
	document.getElementById('annotTl').innerHTML = '<strong>' + esc(sat.name) + ', ' + esc(prod[1].toLowerCase()) + '</strong>Full disk, ' + esc(sat.inst || 'ABI instrument');
	document.getElementById('annotBr').innerHTML = '<strong>Sub-satellite point</strong>0.0° N, ' + esc(sat.lon);

	var actions = document.getElementById('heroActions');
	actions.innerHTML = '';
	// Map lines (Dec 2026): GOES products saved without a map (Color, GeoColor, GeoFusion,
	// Fires) can have borders and coastlines laid over them. The overlays come from
	// scripts/make-map-overlays.py, projected the same way as goesproc's map lines.
	var mapFile = { east: 'goes-east', west: 'goes-west' }[state.sat];
	if (mapFile && /NIGHTLUT|CUSTOMLUT|GeoColor|GeoFusion|Fires/i.test(sub))
	{
		var lines = el('<img class="maplines" alt="" src="maps/' + mapFile + '.svg?v=2">'), on = labPref('mapLines') == '1';
		lines.hidden = !on;
		disk.appendChild(lines);
		var mb = el('<button type="button" class="btn ghost" aria-pressed="' + on + '">Map lines: ' + (on ? 'on' : 'off') + '</button>');
		mb.addEventListener('click', function ()
		{
			on = !on; lines.hidden = !on; labPref('mapLines', on ? '1' : '0');
			mb.setAttribute('aria-pressed', on); mb.textContent = 'Map lines: ' + (on ? 'on' : 'off');
		});
		actions.appendChild(mb);
	}
	if (it.videoPath)
	{
		var playing = false;
		var btn = el('<button type="button" class="btn"><svg viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z"/></svg><span>Play the loop</span></button>');
		btn.addEventListener('click', function ()
		{
			if (!playing) { heroStage.play(API.video(it.videoPath), function () { btn.querySelector('span').textContent = 'Loop not ready yet'; }); btn.querySelector('span').textContent = 'Show still image'; }
			else { heroStage.show(API.img('abi', sub, 1600), prod[1]); btn.querySelector('span').textContent = 'Play the loop'; }
			playing = !playing;
		});
		actions.appendChild(btn);
	}
	actions.appendChild(el('<a class="btn ghost" href="#/imagery/abi/' + enc(sub) + '">Browse Recent Imagery</a>'));

	var tl = document.getElementById('heroTimeline');
	tl.innerHTML = '';
	getJSON(API.meta('abi', sub)).then(function (m)
	{
		var frames = (m.images || []).slice(-48);
		if (!frames.length) { disk.innerHTML = '<span class="loading">No images received yet today</span>'; return; }
		var pend = null;
		timeline(tl, frames, function (f, final)
		{
			clearTimeout(pend);
			pend = setTimeout(function () { heroStage.show(API.img('abi', sub, final ? 1600 : 960, f.timestamp), prod[1] + ', ' + when(f.timestamp)); }, final ? 0 : 60);
		});
	}).catch(function () { disk.innerHTML = '<span class="loading">This product is not available right now</span>'; });
	nowReceivers();
}

// weather words from the NWS observation codes
var WX = { SUNNY: 'Sunny', MOSUNNY: 'Mostly sunny', PTSUNNY: 'Partly sunny', CLEAR: 'Clear', MOCLEAR: 'Mostly clear', FAIR: 'Fair', PTCLDY: 'Partly cloudy', MOCLDY: 'Mostly cloudy', CLOUDY: 'Cloudy', FOG: 'Fog', HAZE: 'Haze', 'LGT RAIN': 'Light rain', RAIN: 'Rain', 'LGT SNOW': 'Light snow', SNOW: 'Snow', DRIZZLE: 'Drizzle', TSTORM: 'Thunderstorms', WINDY: 'Windy', FLURRIES: 'Flurries', 'FRZ RAIN': 'Freezing rain', 'N/A': 'Not reported' };
function wxWords(code) { code = String(code || '').trim(); return WX[code] || (code ? code.charAt(0) + code.slice(1).toLowerCase() : 'Not reported'); }
function pressure(p)
{
	var m = String(p || '').match(/^([\d.]+)([RFS])?/); if (!m) return '–';
	return m[1] + ' in' + ({ R: ', rising', F: ', falling', S: ', steady' }[m[2]] || '');
}
function dayName(d) { return String(d || '').split(',')[0] || '–'; }

function nowWeather()
{
	getJSON(API.weather).then(function (w)
	{
		var days = (w.sevenDayForcast || []).slice(0, 4);
		document.getElementById('nowWx').innerHTML =
			'<div class="reading">' + esc(w.temp || '–') + '<small>°F</small></div>' +
			'<p class="caption" style="margin:6px 0 0">' + esc(wxWords(w.weatherDesc)) + ', observed at ' + esc(titleCase(w.city)) + '</p>' +
			'<dl class="facts">' +
				'<dt>Wind</dt><dd>' + (w.wind ? esc(w.windDirection + ' ' + w.wind + ' mph') : 'Calm') + '</dd>' +
				'<dt>Humidity</dt><dd>' + esc(w.humidity || '–') + '%</dd>' +
				'<dt>Pressure</dt><dd>' + esc(pressure(w.pressure)) + '</dd>' +
			'</dl>' +
			'<div class="forecast-mini">' + days.map(function (d) {
				return '<div><b>' + esc(dayName(d.date).slice(0, 3)) + '</b>' + esc(d.maxTemp != null ? d.maxTemp + '°' : '') + ' <span>' + esc(d.minTemp != null ? d.minTemp + '°' : '') + '</span></div>';
			}).join('') + '</div>';
	}).catch(function () { document.getElementById('nowWx').innerHTML = '<p class="caption">The local observation is not available right now.</p>'; });
}
function titleCase(s) { return String(s || '').toLowerCase().replace(/\b\w/g, function (c) { return c.toUpperCase(); }); }

// The radar the visitor chose in Local settings (5-letter EMWIN code, e.g. GRTLK, ALLAK)
var RADAR_NAMES = { NTHES: 'Northeast', STHES: 'Southeast', GRTLK: 'Great Lakes', STHPL: 'Southern Plains', RCKNT: 'Northern Rockies',
	RCKST: 'Southern Rockies', UMSVY: 'Upper Mississippi Valley', SMSVY: 'Lower Mississippi Valley', PACNW: 'Pacific Northwest',
	PACSW: 'Pacific Southwest', ALLAK: 'Alaska', ALLHI: 'Hawaii', ALLGU: 'Guam', ALLPR: 'Puerto Rico', REFUS: 'United States', ALLUS: 'United States' };
function radarCaption(still)
{
	var c = String((config && config.radarCode) || '').toUpperCase(), n = '';
	var em = config && config.categories && config.categories.emwin;
	if (em && c) Object.keys(em.data).some(function (k) { var d = em.data[k]; if (String(d.filter || '').toUpperCase() == 'RAD' + c && d.title) { n = String(d.title).replace(/^US\s+/, '').replace(/\s*Radar$/i, ''); return true; } });
	n = n || RADAR_NAMES[c] || c || 'Local';
	return n + ' radar ' + (still ? 'composite' : 'composite, last 24 hours');
}

function nowRadar()
{
	var box = document.getElementById('nowRadar');
	var v = config && config.localRadarVideo;
	if (!v) { box.innerHTML = '<p class="empty">No radar loop configured</p>'; return; }
	box.innerHTML = '<video muted loop autoplay playsinline aria-label="Radar loop, last 24 hours"></video>';
	var vid = box.querySelector('video'); vid.src = API.video(v); vid.play().catch(function () {});
}

function sunItem()
{
	var s = config && config.categories.solar; if (!s) return null;
	var keys = Object.keys(s.data);
	var k = keys.indexOf('latestSDO193') > -1 ? 'latestSDO193' : keys[0];
	return k ? { sub: k, title: s.data[k].title } : null;
}
function nowSun()
{
	var s = sunItem(), box = document.getElementById('nowSun');
	if (!s) { box.remove(); return; }
	box.innerHTML = '<img alt="The Sun in extreme ultraviolet" src="' + API.img('solar', s.sub, 480) + '">';
	document.getElementById('nowSunCap').innerHTML = 'Extreme ultraviolet, 19.3 nm, from NASA’s Solar Dynamics Observatory. <a href="#/space">Space weather</a>';
}

function rxState(g)
{
	if (!g || !g.online) return { cls: 'bad', word: 'No signal' };
	if (g.locked) return { cls: 'ok', word: 'Locked' };
	return { cls: 'warn', word: 'Searching' };
}
function nowReceivers()
{
	var box = document.getElementById('nowRx');
	if (!box) return;
	Promise.all(RECEIVERS.map(function (r) { return getJSON(API.stats('goes', r.id)).catch(function () { return null; }); })).then(function (all)
	{
		if (!document.getElementById('nowRx')) return;
		box.innerHTML = '<table class="rx"><thead><tr><th>Satellite</th><th>Viterbi</th><th>Packets/s</th></tr></thead><tbody>' +
			RECEIVERS.map(function (r, i) {
				var g = all[i], st = rxState(g), d = (g && g.decoder) || {};
				return '<tr><td><div class="sat"><span class="dot ' + st.cls + '"></span><div>' + esc(r.sat) + '<small>' + st.word + '</small></div></div></td>' +
					'<td>' + fmt(d.viterbiAvg) + '</td><td>' + fmt(d.packetsPerSec) + '</td></tr>';
			}).join('') + '</tbody></table>';
		// hero status line follows the satellite on show
		var line = document.getElementById('heroStatus');
		if (line)
		{
			var g = all[RECEIVERS.findIndex(function (r) { return r.id == (SATS[state.sat].rx || state.sat); })], st = rxState(g);
			line.innerHTML = '<span class="dot ' + st.cls + '"></span><span>' + esc(SATS[state.sat].name) + ' receiver: ' + st.word.toLowerCase() +
				(g && g.decoder && g.decoder.packetsPerSec ? ', ' + fmt(g.decoder.packetsPerSec) + ' packets a second' : '') + '</span>';
		}
		// small signal gauge for the receiver behind the satellite on show (Himawari comes in on GOES-18's)
		var hr = document.getElementById('heroRx');
		if (hr)
		{
			var rxId = SATS[state.sat].rx || state.sat, rx = RECEIVERS.find(function (r) { return r.id == rxId; }), gg = all[RECEIVERS.indexOf(rx)], sg = rxState(gg), dd = (gg && gg.decoder) || {};
			if (hr.dataset.rx != rxId)
			{
				hr.dataset.rx = rxId;
				hr.innerHTML = rxGaugeHTML('hero', rxId) + '<p class="caption">Signal quality on the ' + esc(rx ? rx.sat : '') + ' dish' + (state.sat == 'himawari' ? ', which also brings in Himawari-9' : '') + '. Tap the gauge for <a href="#/align/' + enc(rxId) + '">Dish alignment</a>.</p>';
			}
			rxGaugeSet('hero', dd.packets > 0 && dd.viterbiAvg != null ? Math.max(0, Math.min(100, (1100 - dd.viterbiAvg) / 10)) : 0, sg.cls);
		}
	});
}

// ------------------------------------------------------------------ IMAGERY
function renderImagery(cat, sub)
{
	var cats = config.categories;
	if (!cat || !cats[cat]) cat = 'abi';
	if (!sub || !cats[cat].data[sub]) return renderTiles(cat);
	var it = cats[cat].data[sub];

	main.innerHTML =
	'<header class="page-head viewer-head"><p style="margin:0 0 10px"><a href="' + (cat == 'emwin' ? '#/emwin' : cat == 'nws' ? '#/emwin/nws' : '#/imagery/' + enc(cat)) + '">All ' + esc(cats[cat].title.toLowerCase()) + '</a></p>' +
		'<div class="viewer-meta"><div><h1 class="h2">' + esc(it.title) + '</h1><p class="caption" style="margin:0">' + esc(cats[cat].title) + '</p></div><div class="viewer-actions" id="vActions"></div></div></header>' +
	'<div class="viewer-frame" id="vFrame"><span class="loading">Loading…</span></div>' +
	'<div class="timeline" id="vTimeline"></div>';

	var frame = document.getElementById('vFrame'), stage = imageStage(frame), currentTs = 0;
	var actions = document.getElementById('vActions');
	if (it.videoPath)
	{
		var playing = false;
		var b = el('<button type="button" class="btn"><svg viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z"/></svg><span>Play the loop</span></button>');
		b.addEventListener('click', function ()
		{
			if (!playing) { stage.play(API.video(it.videoPath), function () {
				b.querySelector('span').textContent = 'Loop not ready yet';
				if (cat == 'solar' && window.LAB_SPACENET === true && !document.getElementById('loopWhy'))
					b.insertAdjacentHTML('afterend', '<p class="caption" id="loopWhy">A loop is made once there are at least 6 images. With internet space weather, each press of Download on the Space page adds one (10 minutes apart); loops are rebuilt every 30 minutes.</p>');
			}); b.querySelector('span').textContent = 'Show still image'; }
			else { if (currentTs) stage.show(API.img(cat, sub, 1600, currentTs), it.title); else { stage.clear && stage.clear(); frame.innerHTML = '<span class="loading">No images received yet today.</span>'; stage = imageStage(frame); } b.querySelector('span').textContent = 'Play the loop'; }
			playing = !playing;
		});
		actions.appendChild(b);
	}
	var full = el('<a class="btn ghost" target="_blank" rel="noopener">Open full resolution</a>');
	actions.appendChild(full);

	getJSON(API.meta(cat, sub)).then(function (m)
	{
		var frames = (m.images || []).slice(-96);
		if (!frames.length) { noImages(); return; }
		var pend = null;
		timeline(document.getElementById('vTimeline'), frames, function (f, final)
		{
			currentTs = f.timestamp;
			full.href = API.orig(cat, sub, f.timestamp);
			clearTimeout(pend);
			pend = setTimeout(function () { stage.show(API.img(cat, sub, final ? 1600 : 960, f.timestamp), it.title + ', ' + when(f.timestamp)); }, final ? 0 : 60);
		});
	}).catch(noImages);

	// Nothing in today's folder (or no folder yet). Video-only products
	// (autoplay = true: tiled timelapses, radar loops) play their video; a
	// still-image product says so and leaves the loop to the Play button.
	function noImages()
	{
		if (it.autoplay) { videoOnly(); return; }
		full.remove();
		frame.innerHTML = '<span class="loading">No images received yet today.' + (it.videoPath ? ' Press <b>Play the loop</b> to see the last 24 hours.' : '') + '</span>';
	}

	// some products (the tiled timelapses) are only a video, with no still images
	function videoOnly()
	{
		full.remove();
		if (!it.videoPath) { frame.innerHTML = '<p class="empty">Nothing received for this product yet.</p>'; return; }
		actions.innerHTML = '<a class="btn ghost" href="' + API.video(it.videoPath) + '" download>Download the video</a>';
		stage.play(API.video(it.videoPath), function () { frame.innerHTML = '<p class="empty">The video for this product could not be loaded.</p>'; }, true);
	}
}

// ------------------------------------------------------------------ GEOMOSAIC
// goescomposite maps (Dec 2026): the station's satellite and the one it
// relays, stitched into one flat map. Listed in abi.ini as fdcomp<style><sat>.
var GEO_STYLES = [['geo', 'GeoColor'], ['ir', 'Enhanced IR'], ['wv', 'Water vapor']];
var GEO_SATS = { 'all': 'Himawari-9 + GOES-18 + GOES-19', '19': 'GOES-19 + GOES-18', '18': 'GOES-18 + Himawari-9' };
var GEO_ORDER = ['all', '19', '18'];
function geoMosaics()
{
	var d = (config.categories.abi || {}).data || {}, out = {};
	Object.keys(d).forEach(function (s) {
		var m = /^fdcomp(geo|ir|wv)(\d\d|all)$/.exec(s);
		if (m) (out[m[2]] = out[m[2]] || {})[m[1]] = s;
	});
	return out;
}

function renderGeoMosaic(sat, style)
{
	var all = geoMosaics(), sats = Object.keys(all).sort(function (a, b) { return GEO_ORDER.indexOf(a) - GEO_ORDER.indexOf(b); });
	var head = '<header class="page-head"><h1 class="display">GeoMosaic</h1><p class="lede">Your satellite and the one it relays, stitched into one map about once an hour. ' +
		'The seams are blended so the satellite with the straighter view wins; on the GeoColor map the night side shows the infrared clouds and city lights.</p>';
	if (!sats.length)
	{
		main.innerHTML = head + '</header><p class="empty">No GeoMosaic maps on this station yet. Re-run the installer and answer <b>yes</b> to “Make GeoMosaic maps?”. ' +
			'The first map appears within an hour, when the relayed satellite’s next image comes in.</p>';
		return;
	}
	if (!all[sat]) sat = sats[0];
	var styles = GEO_STYLES.filter(function (g) { return all[sat][g[0]]; }).map(function (g) { return g[0] == 'geo' && sat == 'all' ? ['geo', 'GeoFusion'] : g; });
	if (!all[sat][style]) style = styles[0][0];
	var sub = all[sat][style], it = config.categories.abi.data[sub], cat = 'abi';

	main.innerHTML = head +
		(sats.length > 1 ? '<div class="chips" style="margin-top:22px" role="group" aria-label="Satellites">' + sats.map(function (k) {
			return '<button type="button" data-sat="' + k + '" aria-pressed="' + (k == sat) + '">' + esc(GEO_SATS[k] || ('GOES-' + k)) + '</button>'; }).join('') + '</div>' : '') +
		'<div class="chips" style="margin-top:' + (sats.length > 1 ? 10 : 22) + 'px" role="group" aria-label="Map">' + styles.map(function (g) {
			return '<button type="button" data-style="' + g[0] + '" aria-pressed="' + (g[0] == style) + '">' + g[1] + '</button>'; }).join('') + '</div></header>' +
		'<div class="viewer-meta"><div><h2 class="h2" style="margin:0">' + esc(GEO_SATS[sat] || '') + ' · ' + esc(styles.filter(function (g) { return g[0] == style; })[0][1]) + '</h2>' +
			'<p class="caption" style="margin:0" id="gmWhen"></p></div><div class="viewer-actions" id="vActions"></div></div>' +
		'<div class="viewer-frame geomosaic" id="vFrame"><span class="loading">Loading…</span></div>' +
		'<div class="timeline" id="vTimeline"></div>' +
		'<p class="caption" style="margin-top:14px">Made on this station by goescomposite (part of goestools). ' +
			(sat == 'all' ? 'Made from both receivers: the GOES-19 images are copied over from the GOES-19 Pi, so every map has all three satellites, water vapor included. ' : '') +
			(sat == '19' ? 'GOES-19 relays only GOES-18’s Channel 13, so the GOES-18 side of the GeoColor map is made from its infrared clouds over NASA Blue Marble, and the water vapor map is GOES-19 alone. ' : '') +
			'City lights: NASA Black Marble 2016.</p>';
	main.querySelectorAll('[data-sat]').forEach(function (b) { b.addEventListener('click', function () { location.hash = '#/geomosaic/' + b.dataset.sat + '/' + style; }); });
	main.querySelectorAll('[data-style]').forEach(function (b) { b.addEventListener('click', function () { location.hash = '#/geomosaic/' + sat + '/' + b.dataset.style; }); });

	var frame = document.getElementById('vFrame'), stage = imageStage(frame), actions = document.getElementById('vActions'), currentTs = 0;
	if (it.videoPath)
	{
		var playing = false;
		var b = el('<button type="button" class="btn"><svg viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z"/></svg><span>Play the loop</span></button>');
		b.addEventListener('click', function ()
		{
			if (!playing) { stage.play(API.video(it.videoPath), function () { b.querySelector('span').textContent = 'Loop not ready yet (it needs 6 maps)'; }); b.querySelector('span').textContent = 'Show still image'; }
			else { stage.show(API.img(cat, sub, 2000, currentTs), it.title); b.querySelector('span').textContent = 'Play the loop'; }
			playing = !playing;
		});
		actions.appendChild(b);
	}
	var full = el('<a class="btn ghost" target="_blank" rel="noopener">Open full resolution</a>');
	actions.appendChild(full);

	getJSON(API.meta(cat, sub)).then(function (m)
	{
		var frames = (m.images || []).slice(-96);
		if (!frames.length) { frame.innerHTML = '<p class="empty">No map yet. The first one appears when the relayed satellite’s next image comes in (about once an hour).</p>'; full.remove(); return; }
		var pend = null;
		timeline(document.getElementById('vTimeline'), frames, function (f, final)
		{
			currentTs = f.timestamp;
			full.href = API.orig(cat, sub, f.timestamp);
			document.getElementById('gmWhen').textContent = when(f.timestamp);
			clearTimeout(pend);
			pend = setTimeout(function () { stage.show(API.img(cat, sub, final ? 2000 : 1200, f.timestamp), it.title + ', ' + when(f.timestamp)); }, final ? 0 : 60);
		});
	}).catch(function () { frame.innerHTML = '<p class="empty">The maps could not be loaded.</p>'; full.remove(); });
}

// every product in a group as a grid of thumbnails
function renderTiles(cat)
{
	var cats = config.categories, data = cats[cat].data;
	main.innerHTML =
	'<header class="page-head"><h1 class="display">Imagery</h1><p class="lede">The latest image of every product the station receives. Choose one to step through its history or play its loop.</p>' +
		'<div class="chips" style="margin-top:22px" role="group" aria-label="Group">' + Object.keys(cats).map(function (c) {
			return '<button type="button" data-cat="' + esc(c) + '" aria-pressed="' + (c == cat) + '">' + esc(cats[c].title) + ' <span class="muted">' + Object.keys(cats[c].data).length + '</span></button>';
		}).join('') + '</div></header>' +
	tileGrid(cat);
	main.querySelectorAll('[data-cat]').forEach(function (b) { b.addEventListener('click', function () { location.hash = '#/imagery/' + enc(b.dataset.cat); }); });
}

function tileGrid(cat)
{
	var data = config.categories[cat].data;
	return '<div class="tiles">' + Object.keys(data).map(function (s) {
		var d = data[s];
		return '<a class="tile" href="#/imagery/' + enc(cat) + '/' + enc(s) + '"><div class="thumb"><img loading="lazy" decoding="async" alt="" src="' + API.img(cat, s, 320) + '" onerror="labNoThumb(this)"' + (d.videoPath ? ' data-video="' + esc(API.video(d.videoPath)) + '"' : '') + '></div>' +
			'<span class="tile-title">' + esc(d.title) + '</span>' + (d.videoPath ? '<span class="tile-note">Loop available</span>' : '') + '</a>';
	}).join('') + '</div>';
}

// no still image: show the first moments of the product's video instead, if it has one
window.labNoThumb = function (img)
{
	var box = img.parentNode, src = img.getAttribute('data-video');
	if (!src) { box.classList.add('none'); return; }
	var v = document.createElement('video');
	v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.src = src + '#t=2';
	v.onerror = function () { box.classList.add('none'); };
	img.replaceWith(v);
};

// Vitality sends the forecast discussion as HTML; keep only its text
function plainParas(html)
{
	var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
	var ps = Array.prototype.map.call(doc.querySelectorAll('p'), function (p) { return p.textContent; });
	if (!ps.length) ps = [doc.body.textContent];
	return ps.map(function (t) { return t.replace(/^\s*\.+\s*/, '').replace(/\s+/g, ' ').trim(); }).filter(Boolean);
}

// ------------------------------------------------------------------ EMWIN
function renderEmwin(view)
{
	var cats = config.categories, bulletins = view == 'bulletins', nws = view == 'nws' && !!cats.nws, gfx = !bulletins && !nws;
	function segBtn(v, label, on, n) { return '<button type="button" data-v="' + v + '" aria-pressed="' + on + '">' + label + (n ? ' <span class="muted">' + n + '</span>' : '') + '</button>'; }
	main.innerHTML =
	'<header class="page-head"><h1 class="display">EMWIN</h1><p class="lede">The Emergency Managers Weather Information Network: weather graphics, National Weather Service charts and bulletins that GOES-19 rebroadcasts alongside its imagery.</p>' +
		'<div class="seg" style="margin-top:22px" role="group" aria-label="View">' +
			segBtn('', 'EMWIN graphics', gfx, cats.emwin && Object.keys(cats.emwin.data).length) +
			(cats.nws ? segBtn('nws', 'NWS charts', nws, Object.keys(cats.nws.data).length) : '') +
			segBtn('bulletins', 'Bulletins', bulletins) + '</div></header>' +
	'<div id="emwinBody"></div>';
	main.querySelectorAll('[data-v]').forEach(function (b) { b.addEventListener('click', function () { location.hash = '#/emwin' + (b.dataset.v ? '/' + b.dataset.v : ''); }); });
	var body = document.getElementById('emwinBody');
	if (gfx || nws)
	{
		var cat = nws ? 'nws' : 'emwin';
		body.innerHTML = cats[cat] ? groupedCharts(cat) : '<p class="empty">No EMWIN graphics are configured.</p>';
		chartTimes(cat, body);
		return;
	}
	var list = (config.otherEmwin && config.otherEmwin.system) || [];
	var mine = myBulletins(), hidden = hiddenBulletins();
	body.innerHTML = '<p class="caption">Reading the latest bulletins…</p>';
	getJSON('../dataHandler.php?type=metadata&id=otherEmwin').then(function (m)
	{
		var sys = m.system || [], usr = m.user || [];
		// one list: the viewer's own choices first, then the station's (minus any the viewer switched off)
		var cards = mine.map(function (b, i) { return { title: b.title, msgs: usr[i] || [], own: true }; })
			.concat(list.map(function (b, i) { return { title: b.title, msgs: sys[i] || [], key: b.title }; })
			.filter(function (c) { return !hidden[c.key]; }));
		body.innerHTML =
			'<div class="reader-nav" style="margin-bottom:18px"><span class="muted">' + (mine.length ? mine.length + ' of your own bulletins plus the station\'s list' : 'Showing the station\'s bulletins. Add your local NWS office\'s warnings and forecasts.') + '</span>' +
				'<button type="button" class="btn" id="bulPick">Choose your bulletins</button></div>' +
			'<div id="bulPanel" hidden></div>' +
			(cards.length ? '<div class="accordion">' + cards.map(function (c, i) {
				var n = c.msgs.length;
				return '<section class="acc' + (n ? '' : ' none') + '">' +
					'<h2><button type="button" class="acc-btn" aria-expanded="false" aria-controls="acc' + i + '" data-i="' + i + '"' + (n ? '' : ' disabled') + '>' +
						'<span class="acc-title">' + esc(titleCaseKeep(c.title)) + (c.own ? ' <span class="muted">yours</span>' : '') + '</span>' +
						'<span class="acc-count">' + (n ? n + (n == 1 ? ' message' : ' messages') : 'No messages') + '</span>' +
						'<svg class="acc-chev" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg></button></h2>' +
					'<div class="acc-panel" id="acc' + i + '" hidden></div></section>';
			}).join('') + '</div>' : '<p class="empty">No bulletins chosen yet.</p>') +
			(m.satelliteTleDate ? '<p class="caption" style="margin-top:28px">Orbit data for ' + (m.satelliteTle || []).length + ' satellites last received ' + esc(m.satelliteTleDate) + '.</p>' : '');

		document.getElementById('bulPick').addEventListener('click', function () {
			var p = document.getElementById('bulPanel');
			if (p.hidden) bulletinPicker(p, m.allUnique || [], list, mine, hidden);
			p.hidden = !p.hidden;
		});
		function showMsg(panel, i, at)
		{
			var all = cards[i].msgs;
			var paras = bulletinParas(all[at]);
			// messages arrive oldest first; show the newest first, like the classic page
			var back = all.length - 1 - at;
			panel.innerHTML =
				(all.length > 1 ? '<div class="reader-nav"><button type="button" class="btn ghost" data-step="1"' + (back == 0 ? ' disabled' : '') + '>‹ Newer</button>' +
					'<span class="muted">' + (back == 0 ? 'Newest' : back + (back == 1 ? ' message' : ' messages') + ' back') + ', ' + all.length + ' in all</span>' +
					'<button type="button" class="btn ghost" data-step="-1"' + (at == 0 ? ' disabled' : '') + '>Older ›</button></div>' : '') +
				'<div class="bulletin">' + paras.map(function (t, k) { return '<p' + (k == 0 ? ' class="b-head"' : '') + '>' + esc(t) + '</p>'; }).join('') + '</div>';
			panel.querySelectorAll('[data-step]').forEach(function (btn) { btn.addEventListener('click', function () { showMsg(panel, i, at + +btn.dataset.step); }); });
		}
		body.querySelectorAll('.acc-btn').forEach(function (btn)
		{
			btn.addEventListener('click', function ()
			{
				var i = +btn.dataset.i, panel = document.getElementById('acc' + i), open = btn.getAttribute('aria-expanded') == 'true';
				btn.setAttribute('aria-expanded', !open);
				panel.hidden = open;
				btn.closest('.acc').classList.toggle('open', !open);
				if (!open && !panel.firstChild) showMsg(panel, i, cards[i].msgs.length - 1);
			});
		});
	}).catch(function () { body.innerHTML = '<p class="empty">The bulletins could not be read. Check that the EMWIN folder is reachable, then reload.</p>'; });
}

// ---- Each viewer's own EMWIN bulletins (Nov 2026) ----
// Saved in this browser only, in the same "otheremwin" cookie the classic site's
// "Load Additional Data" uses, so choices show up on both sites.
var PIL_NAMES = {
	AFD: 'Area forecast discussion', ZFP: 'Zone forecast', HWO: 'Hazardous weather outlook', SPS: 'Special weather statement',
	FFA: 'Flood watch', FFW: 'Flash flood warning', FFS: 'Flash flood statement', FLW: 'Flood warning', FLS: 'Flood statement and advisory',
	SVR: 'Severe thunderstorm warning', SVS: 'Severe weather statement', TOR: 'Tornado warning', WSW: 'Winter weather warnings, watches and advisories',
	NPW: 'Wind, heat, fog and frost advisories', WCN: 'Watch county notice', RWR: 'Regional weather roundup', NOW: 'Short-term forecast',
	PNS: 'Public information statement', LSR: 'Local storm reports', CLI: 'Daily climate report', CLM: 'Monthly climate report',
	RVS: 'River statement', RVA: 'River summary', RVD: 'Daily river forecast', HYD: 'Hydrology summary', ESF: 'Hydrologic outlook',
	MWW: 'Marine weather message', SMW: 'Special marine warning', MWS: 'Marine weather statement', CWF: 'Coastal waters forecast',
	NSH: 'Nearshore marine forecast', GLF: 'Great Lakes forecast', OFF: 'Offshore forecast', FWF: 'Fire weather forecast', RFW: 'Red flag warning',
	AQA: 'Air quality alert', CEM: 'Civil emergency message', EQR: 'Earthquake report', RER: 'Record event report', SFT: 'Tabular state forecast',
	SFP: 'State forecast', PFM: 'Point forecast matrix', AFM: 'Area forecast matrix', TCV: 'Tropical cyclone watches and warnings',
	TCP: 'Tropical cyclone public advisory', TCD: 'Tropical cyclone discussion', TWO: 'Tropical weather outlook', SWO: 'Storm Prediction Center outlook',
	SEL: 'Severe weather watch', PTS: 'Probabilistic outlook points', ADM: 'Administrative message', FTM: 'Radar outage notice', ALT: 'Space weather alert',
	WAT: 'Space weather watch', WAR: 'Space weather warning', SUM: 'Space weather summary', VAA: 'Volcanic ash advisory', FVX: 'Volcano message'
};
var PIL_SUGGESTED = { FLW: 1, FFW: 1, FFA: 1, FLS: 1, SVR: 1, TOR: 1, SVS: 1, WSW: 1, SPS: 1, HWO: 1, NPW: 1, MWW: 1, AFD: 1 };
function pilName(p) { return PIL_NAMES[p] || p; }
function myBulletins()
{
	var c = (document.cookie.match(/(?:^|;\s*)otheremwin=([^;]*)/) || [])[1];
	if (!c) return [];
	try { c = decodeURIComponent(c); } catch (e) { return []; }
	return c.split('~').map(function (card) {
		var p = card.split('!'); if (p.length != 4) return null;
		var id; try { id = atob(p[0].replace(/-/g, '=')); } catch (e) { return null; }
		return { identifier: id, title: p[1], format: +p[2] ? 'paragraph' : 'formatted', truncate: p[3] };
	}).filter(Boolean);
}
function saveMyBulletins(cards)
{
	var v = cards.map(function (b) {
		return [btoa(b.identifier).replace(/=/g, '-'), String(b.title).replace(/[!~]/g, ''), b.format == 'formatted' ? 0 : 1, b.truncate || 0].join('!');
	}).join('~');
	var host = location.hostname, dom = /^[\d.]+$/.test(host) || host.indexOf('.') < 0 ? '' : ';domain=.' + host;
	document.cookie = 'otheremwin=' + encodeURIComponent(v) + ';expires=' + new Date(Date.now() + 365 * 864e5).toUTCString() + ';path=/' + dom;
	if (!v) document.cookie = 'otheremwin=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/' + dom;
}
function hiddenBulletins() { try { return JSON.parse(localStorage.getItem('labHiddenBulletins') || '{}'); } catch (e) { return {}; } }
function bulletinPicker(panel, all, stationList, mine, hidden)
{
	var have = {}; mine.forEach(function (b) { have[b.identifier] = 1; });
	var office = ''; try { office = localStorage.getItem('labNwsOffice') || ''; } catch (e) {}
	if (!office) { var m = mine.map(function (b) { return (b.identifier.match(/\)?([A-Z]{3})\[A-Z0-9\]\{2\}$/) || [])[1]; }).filter(Boolean); office = m[0] || ''; }
	var offices = {}; all.forEach(function (id) { offices[id.substr(3, 3)] = 1; });
	function idFor(pil, off) { return pil + off + '[A-Z0-9]{2}'; }
	function box(id, title, checked, note) {
		return '<label style="display:flex;gap:8px;align-items:baseline;margin:4px 0"><input type="checkbox" data-id="' + esc(id) + '" data-title="' + esc(title) + '"' + (checked ? ' checked' : '') + '><span>' + esc(title) + (note ? ' <span class="muted">' + esc(note) + '</span>' : '') + '</span></label>';
	}
	function officeList(off) {
		var pils = {}; all.forEach(function (id) { if (id.substr(3, 3) == off) pils[id.substr(0, 3)] = 1; });
		var keys = Object.keys(pils).sort(function (a, b) { return (PIL_SUGGESTED[b] ? 1 : 0) - (PIL_SUGGESTED[a] ? 1 : 0) || pilName(a).localeCompare(pilName(b)); });
		if (!off) return '<p class="muted">Type your office\'s 3-letter code above, for example MKX for Milwaukee/Sullivan. You can look yours up at weather.gov.</p>';
		if (!keys.length) return '<p class="muted">Nothing from ' + esc(off) + ' has been received yet. Check the code, or try again after the station has run for a while.</p>';
		var fresh = !mine.some(function (b) { return b.identifier.indexOf(off + '[') > 0; });
		return keys.map(function (p) { var id = idFor(p, off); return box(id, pilName(p) + ' (' + off + ')', have[id] || (fresh && PIL_SUGGESTED[p]), p); }).join('');
	}
	var lakes = all.filter(function (id) { return /^(GLF|NSH|CWF|OFF)/.test(id); });
	panel.innerHTML =
		'<div class="bul-panel">' +
		'<h2 class="h3" style="margin-top:0">Choose your bulletins</h2>' +
		'<p class="muted" style="margin-top:0">Saved in this browser only, so everyone viewing the station picks their own. The classic site uses the same choices.</p>' +
		'<h3>Your NWS office</h3>' +
		'<input id="bulOffice" list="bulOffices" maxlength="3" value="' + esc(office) + '" placeholder="MKX" style="text-transform:uppercase;width:7em" aria-label="NWS office code">' +
		'<datalist id="bulOffices">' + Object.keys(offices).sort().map(function (o) { return '<option value="' + esc(o) + '">'; }).join('') + '</datalist>' +
		'<div id="bulOfficeList" style="margin-top:10px">' + officeList(office) + '</div>' +
		(lakes.length ? '<h3>Great Lakes and marine forecasts</h3>' + lakes.map(function (id) { return box(id, pilName(id.substr(0, 3)) + ' (' + id.substr(3) + ')', have[id], id); }).join('') : '') +
		(window.EMWIN_CATALOG ? '<h3>Tsunami and tropical bulletins</h3><p class="muted" style="margin:0 0 6px">From the NWS EMWIN product catalog, by region. These only have messages when the NWS issues them, for example during a hurricane or tsunami.</p>' +
			EMWIN_CATALOG.map(function (g) {
				var n = 0, inner = g.regions.map(function (r) {
					return '<div style="margin:6px 0 10px 4px"><b>' + esc(r.name) + '</b>' + r.items.map(function (it) {
						var id = emwinCatalogId(it.id); if (have[id]) n++;
						return box(id, emwinCatalogTitle(r, it), have[id]).replace('<span>' + esc(emwinCatalogTitle(r, it)), '<span>' + esc(it.title));
					}).join('') + '</div>';
				}).join('');
				return '<details style="margin:4px 0"' + (n ? ' open' : '') + '><summary style="cursor:pointer">' + esc(g.group) + (n ? ' <span class="muted">' + n + ' on</span>' : '') + '</summary>' + inner + '</details>';
			}).join('') : '') +
		'<h3>Any other bulletin received</h3>' +
		'<input id="bulFind" placeholder="Search, e.g. RWR or SWODY1" style="width:16em" aria-label="Search all received bulletins"><div id="bulFound"></div>' +
		(stationList.length ? '<h3>The station\'s bulletins</h3>' + stationList.map(function (b) {
			return '<label style="display:flex;gap:8px;margin:4px 0"><input type="checkbox" data-station="' + esc(b.title) + '"' + (hidden[b.title] ? '' : ' checked') + '><span>' + esc(titleCaseKeep(b.title)) + '</span></label>';
		}).join('') : '') +
		'<div class="reader-nav" style="margin-top:18px"><button type="button" class="btn ghost" id="bulClear">Remove all of mine</button><button type="button" class="btn" id="bulSave">Save</button></div></div>';
	var offIn = panel.querySelector('#bulOffice');
	offIn.addEventListener('input', function () { var v = offIn.value.toUpperCase().replace(/[^A-Z]/g, ''); if (v.length == 3 || !v) panel.querySelector('#bulOfficeList').innerHTML = officeList(v); });
	panel.querySelector('#bulFind').addEventListener('input', function () {
		var q = this.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
		panel.querySelector('#bulFound').innerHTML = q.length < 2 ? '' : all.filter(function (id) { return id.indexOf(q) >= 0; }).slice(0, 30)
			.map(function (id) { return box(id, pilName(id.substr(0, 3)) + ' (' + id.substr(3) + ')', have[id], id); }).join('') || '<p class="muted">Nothing received matches.</p>';
	});
	panel.querySelector('#bulClear').addEventListener('click', function () { saveMyBulletins([]); location.reload(); });
	panel.querySelector('#bulSave').addEventListener('click', function () {
		var keep = mine.slice(), seen = {};
		// boxes on screen decide their own bulletin; everything else already saved stays
		panel.querySelectorAll('input[data-id]').forEach(function (cb) {
			var id = cb.dataset.id, at = keep.findIndex(function (b) { return b.identifier == id; });
			if (seen[id]) return; seen[id] = 1;
			if (cb.checked && at < 0) keep.push({ identifier: id, title: cb.dataset.title, format: 'paragraph', truncate: 0 });
			if (!cb.checked && at >= 0) keep.splice(at, 1);
		});
		if (window.emwinSaveUserCards ? !emwinSaveUserCards(keep) : (saveMyBulletins(keep), false)) {
			alert('That is too many bulletins to remember in this browser. Untick a few and save again.'); return;
		}
		var hide = {}; panel.querySelectorAll('input[data-station]').forEach(function (cb) { if (!cb.checked) hide[cb.dataset.station] = 1; });
		try { localStorage.setItem('labHiddenBulletins', JSON.stringify(hide)); localStorage.setItem('labNwsOffice', offIn.value.toUpperCase()); } catch (e) {}
		location.reload();
	});
}
// EMWIN and NWS graphics, grouped like the classic site's pages: whole charts (not cropped),
// the time of each latest image, and radar loops playing in place when the product is set to autoplay
var CHART_GROUPS = {
	emwin: [['Radar', /radar/i], ['Satellite', /meteosat|himawari|goes|sat\b|satellite|hurricane basin|cloud tops/i], ['Forecasts and outlooks', /./]],
	nws: [['Atlantic and Caribbean', /^(atl|car|gulf|watl|hiwind_atl)/i], ['Pacific', /^(pac|epac|hiwind_pac)/i], ['United States', /./]]
};
function groupedCharts(cat)
{
	var data = config.categories[cat].data, groups = CHART_GROUPS[cat], seen = {};
	return groups.map(function (g) {
		var keys = Object.keys(data).filter(function (s) { if (seen[s] || !g[1].test(cat == 'nws' ? s : data[s].title)) return false; seen[s] = 1; return true; });
		if (!keys.length) return '';
		return '<h2 class="h3" style="margin:34px 0 14px">' + esc(g[0]) + ' <span class="muted">' + keys.length + '</span></h2>' +
			'<div class="tiles charts">' + keys.map(function (s) {
				var d = data[s], live = d.videoPath && (d.autoplay === true || d.autoplay == '1' || d.autoplay == 'true');
				return '<a class="tile" href="#/imagery/' + enc(cat) + '/' + enc(s) + '"><div class="thumb">' +
					(live ? '<video muted loop autoplay playsinline preload="metadata" src="' + esc(API.video(d.videoPath)) + '" aria-label="' + esc(d.title) + ' loop"></video>'
						: '<img loading="lazy" decoding="async" alt="" src="' + API.img(cat, s, 480) + '" onerror="labNoThumb(this)"' + (d.videoPath ? ' data-video="' + esc(API.video(d.videoPath)) + '"' : '') + '>') +
					'</div><span class="tile-title">' + esc(d.title) + '</span><span class="tile-note" data-when="' + esc(s) + '">' + (live ? 'Loop, last 24 hours' : '&nbsp;') + '</span></a>';
			}).join('') + '</div>';
	}).join('');
}
// fill in "3 h ago" under each still chart (a few lookups at a time)
function chartTimes(cat, root)
{
	var notes = Array.prototype.slice.call(root.querySelectorAll('[data-when]')).filter(function (n) { return n.textContent.trim() === ''; });
	(function next() {
		var batch = notes.splice(0, 4); if (!batch.length) return;
		Promise.all(batch.map(function (n) {
			return getJSON(API.meta(cat, n.dataset.when)).then(function (m) {
				var f = (m.images || [])[m.images.length - 1];
				n.textContent = f ? ago(f.timestamp) : 'No image yet';
			}).catch(function () { n.textContent = ''; });
		})).then(next);
	})();
}

// bulletin text arrives as HTML paragraphs with <br> line breaks; keep the text and the line breaks only
function bulletinParas(html)
{
	var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
	doc.querySelectorAll('br').forEach(function (br) { br.replaceWith('\n'); });
	var ps = Array.prototype.map.call(doc.querySelectorAll('p'), function (p) { return p.textContent; });
	if (!ps.length) ps = [doc.body.textContent];
	return ps.map(function (t) { return t.replace(/[ \t]+/g, ' ').replace(/^\s+|\s+$/g, ''); }).filter(Boolean);
}
// "LOCAL MKX NWS FLOOD WARNING" reads better as "Local MKX NWS Flood Warning"; leave mixed-case titles alone
function titleCaseKeep(t) { t = String(t || '').trim(); return t == t.toUpperCase() ? t.toLowerCase().replace(/\b\w/g, function (c) { return c.toUpperCase(); }).replace(/\b(Nws|Mkx|Emwin|Sdm|Ops)\b/g, function (w) { return w.toUpperCase(); }) : t; }

// ------------------------------------------------------------------ WARNINGS
// Warnings for the selected location, in red next to the "Local weather" title.
// Weather, flood, winter, hurricane, civil emergency, evacuation and AMBER/Blue alerts
// come from the NWS bulletins the station receives over EMWIN (dataHandler alertJSON
// already matches them to this location's map outline or forecast zone and drops
// expired ones). Earthquakes don't come that way, so those are from USGS's live
// feed: magnitude 2.5 and up within 500 km in the last 24 hours.
var WX_ALERT_KINDS = [
	['hurricaneStatement', 'Hurricane local statement'], ['civilDangerWarnings', 'Civil danger warning'],
	['localEmergencies', 'Local area emergency'], ['localEvacuations', 'Evacuation order'],
	['amberAlerts', 'AMBER alert'], ['blueAlerts', 'Blue alert'], ['spaceWeatherAlerts', 'Space weather alert']
];
function wxAlertParas(html)
{
	var doc = new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html');
	var ps = Array.prototype.map.call(doc.querySelectorAll('p'), function (p) { return p.textContent.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
	return ps.length ? ps : [doc.body.textContent.replace(/\s+/g, ' ').trim()].filter(Boolean);
}
function wxAlertText(html) { return new DOMParser().parseFromString('<body>' + html + '</body>', 'text/html').body.textContent.trim(); }
function wxQuakes()
{
	var p = readProfiles()[parseInt(vgGetCookie('selectedProfile'), 10) || 0] || {}, lat = parseFloat(p.lat), lon = parseFloat(p.lon);
	if (!isFinite(lat) || !isFinite(lon)) return Promise.resolve([]);
	var since = new Date(Date.now() - 86400000).toISOString().slice(0, 19);
	return getJSON('https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minmagnitude=2.5&maxradiuskm=500&latitude=' + lat + '&longitude=' + lon + '&starttime=' + since)
		.then(function (g) { return (g.features || []).map(function (f) { var q = f.properties; return {
			title: 'Earthquake, magnitude ' + fmt(q.mag, 1), sub: (q.place || '') + ', ' + dayTimeFmt.format(new Date(q.time)),
			paras: [(q.tsunami ? 'A tsunami message has been issued for this earthquake. ' : '') + 'From the USGS earthquake feed' + (q.felt ? '; ' + q.felt + ' people reported feeling it' : '') + '.'],
			link: q.url }; }); })
		.catch(function () { return []; });
}
function wxAlerts()
{
	var box = document.getElementById('wxAlerts');
	if (!box) return;
	// alertJSON first: the server sets this browser's location profile on its first visit, and the quake search reads it
	getJSON('../dataHandler.php?type=alertJSON').catch(function () { return null; }).then(function (a) { return wxQuakes().then(function (q) { return [a, q]; }); }).then(function (res)
	{
		var a = res[0] || {}, items = [];
		(a.weatherWarnings || []).forEach(function (h)
		{
			var m = /Alert type:\s*<\/b>(.*?)<br/i.exec(h), o = /Issued By:\s*<\/b>(.*?)<br/i.exec(h), t = /Issue Time:\s*<\/b>(.*?)<br/i.exec(h);
			items.push({ title: titleCaseKeep(m ? wxAlertText(m[1]) : 'Weather warning'), sub: [o && wxAlertText(o[1]), t && wxAlertText(t[1])].filter(Boolean).join(', '), paras: wxAlertParas(h.replace(/^[\s\S]*?Issue Time:[\s\S]*?<br\s*\/?>/i, '')) });
		});
		WX_ALERT_KINDS.forEach(function (k) { (a[k[0]] || []).forEach(function (h)
		{
			var ps = wxAlertParas(h); if (!ps.length) return;
			// space weather messages name themselves, e.g. "ALERT: Geomagnetic K-index of 7"
			var n = k[0] == 'spaceWeatherAlerts' ? /\b(ALERT|WATCH|WARNING):\s*([^.]{4,80})/.exec(ps.join(' ')) : null;
			items.push({ title: n ? 'Space weather ' + n[1].toLowerCase() + ': ' + n[2].trim() : k[1], sub: '', paras: ps });
		}); });
		items = items.concat(res[1]);
		var sig = JSON.stringify(items);
		if (box.dataset.sig == sig) return;
		box.dataset.sig = sig;
		var wasOpen = box.querySelector('.wx-alert-drop:not([hidden])') != null;
		if (!items.length) { box.innerHTML = '<span class="wx-alert-none">No warnings in effect</span>'; return; }
		box.innerHTML = '<button type="button" class="wx-alert-btn" aria-expanded="false" aria-controls="wxAlertDrop" title="' + esc(items.map(function (it) { return it.title; }).join(', ')) + '">' +
				'<span aria-hidden="true">⚠</span> ' + (box.classList.contains('compact') ? items.length + (items.length == 1 ? ' warning' : ' warnings') : esc(items[0].title) + (items.length > 1 ? ' <small>+' + (items.length - 1) + ' more</small>' : '')) + ' <span aria-hidden="true">▾</span></button>' +
			'<div class="wx-alert-drop" id="wxAlertDrop" hidden>' + items.map(function (it)
			{
				return '<details class="wx-alert"' + (items.length == 1 ? ' open' : '') + '><summary><b>' + esc(it.title) + '</b>' + (it.sub ? '<span>' + esc(it.sub) + '</span>' : '') + '</summary>' +
					it.paras.map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + (it.link ? '<p><a href="' + esc(it.link) + '" target="_blank" rel="noopener">USGS details</a></p>' : '') + '</details>';
			}).join('') +
			'<p class="wx-alert-src">Warnings from National Weather Service bulletins received by satellite over EMWIN for this location, plus NOAA’s strongest space weather alerts and watches, also received over EMWIN. Earthquakes from the USGS feed.</p>' +
			'<p class="wx-alert-src wx-alert-disclaim">Received by an amateur satellite station and may be late, incomplete or missing. Not a substitute for NOAA Weather Radio, phone emergency alerts or <a href="https://www.weather.gov/" target="_blank" rel="noopener">weather.gov</a>.</p></div>';
		var btn = box.querySelector('.wx-alert-btn'), drop = box.querySelector('.wx-alert-drop');
		function show(on) { drop.hidden = !on; btn.setAttribute('aria-expanded', on ? 'true' : 'false'); }
		btn.addEventListener('click', function (e) { e.stopPropagation(); show(drop.hidden); });
		drop.addEventListener('click', function (e) { e.stopPropagation(); });
		if (!window._wxAlertClose)
		{
			window._wxAlertClose = true;
			document.addEventListener('click', function () { var d = document.getElementById('wxAlertDrop'); if (d && !d.hidden) d.previousElementSibling.click(); });
			document.addEventListener('keydown', function (e) { var d = document.getElementById('wxAlertDrop'); if (e.key == 'Escape' && d && !d.hidden) d.previousElementSibling.click(); });
		}
		if (wasOpen) show(true);
	});
}

// ------------------------------------------------------------------ WEATHER
function renderWeather()
{
	main.innerHTML =
	'<header class="page-head"><div class="wx-head"><h1 class="display">Local weather</h1><div class="wx-alerts" id="wxAlerts"></div></div><p class="lede">The latest National Weather Service observation and forecast, received by satellite over EMWIN rather than the internet.</p></header>' +
	'<div class="wx"><div id="wxNow"><p class="caption">Reading the latest observation…</p></div>' +
	'<div><div class="media" id="wxRadar" style="aspect-ratio:16/11"></div><p class="caption" id="wxRadarCap">' + esc(radarCaption()) + '</p></div></div>' +
	'<h2 class="h2" style="margin-top:40px" id="wxWeekHead">The week ahead</h2><div class="week" id="wxWeek"></div>';

	every(120000, wxAlerts);
	var v = config.localRadarVideo, rb = document.getElementById('wxRadar');
	if (v) { rb.innerHTML = '<video muted loop autoplay playsinline controls aria-label="Radar loop"></video>'; rb.querySelector('video').src = API.video(v); }

	getJSON(API.weather).then(function (w)
	{
		// no radar loop made for this radar: show its newest image instead
		var imgs = (w.localRadarMetadata && w.localRadarMetadata.images) || [];
		if (!v && imgs.length)
		{
			var last = imgs[imgs.length - 1];
			rb.innerHTML = '<img alt="Radar" style="width:100%;height:100%;object-fit:contain" src="../dataHandler.php?type=localRadarData&timestamp=' + enc(last.timestamp) + '">';
			document.getElementById('wxRadarCap').textContent = radarCaption(true) + ', ' + when(last.timestamp) + '.';
		}
		else if (!v) rb.innerHTML = '<p class="empty">No radar images for this location yet</p>';
		document.getElementById('wxNow').innerHTML =
			'<div class="reading">' + esc(w.temp || '–') + '<small>°F</small></div>' +
			'<p class="h3" style="margin-top:10px">' + esc(wxWords(w.weatherDesc)) + '</p>' +
			'<p class="caption" style="margin:0">' + esc(titleCase(w.city)) + ', ' + esc(w.state || '') + (w.weatherTime ? '. ' + esc(titleCase(w.weatherTime)) : '') + '</p>' +
			'<dl class="facts">' +
				'<dt>Wind</dt><dd>' + (w.wind ? esc(w.windDirection + ' ' + w.wind + ' mph') : 'Calm') + (w.windGust && w.windGust != 'N/A' ? ', gusts ' + esc(w.windGust.toLowerCase()) : '') + '</dd>' +
				'<dt>Humidity</dt><dd>' + esc(w.humidity || '–') + '%</dd>' +
				(w.dewPoint ? '<dt>Dew point</dt><dd>' + esc(w.dewPoint) + '°F</dd>' : '') +
				'<dt>Pressure</dt><dd>' + esc(pressure(w.pressure)) + '</dd>' +
				(w.remarks ? '<dt>Remarks</dt><dd>' + esc(w.remarks) + '</dd>' : '') +
			'</dl>' +
			(w.summary ? '<div class="discussion">' + plainParas(w.summary).map(function (t, i) { return '<p' + (i == 0 ? ' class="caption"' : '') + '>' + esc(t) + '</p>'; }).join('') + '</div>' : '');
		// no Point Forecast Matrix for this area: use the zone forecast's periods
		var periods = w.forecast && typeof w.forecast == 'object' ? Object.keys(w.forecast) : [];
		if (!(w.sevenDayForcast || []).length && periods.length)
		{
			document.getElementById('wxWeekHead').textContent = 'The forecast';
			document.getElementById('wxWeek').innerHTML = periods.slice(0, 8).map(function (p) {
				return '<div><div class="day">' + esc(titleCase(p)) + '</div><div class="pop" style="white-space:normal">' + esc(String(w.forecast[p]).trim()) + '</div></div>';
			}).join('');
			return;
		}
		if (!(w.sevenDayForcast || []).length) { document.getElementById('wxWeek').innerHTML = '<p class="caption">No forecast received for this location yet.</p>'; return; }
		document.getElementById('wxWeek').innerHTML = (w.sevenDayForcast || []).map(function (d) {
			var pop = Math.max(+d.amPrecip || 0, +d.pmPrecip || 0);
			return '<div><div class="day">' + esc(dayName(d.date)) + '</div>' +
				'<div class="temps">' + esc(d.maxTemp != null ? d.maxTemp + '°' : '–') + ' <span>' + esc(d.minTemp != null ? d.minTemp + '°' : '') + '</span></div>' +
				'<div class="pop">' + pop + '% chance of precipitation</div><div class="bar"><i style="width:' + pop + '%"></i></div></div>';
		}).join('');
	}).catch(function () { document.getElementById('wxNow').innerHTML = '<p class="caption">The local observation is not available right now.</p>'; });
}

// ------------------------------------------------------------------ SPACE WEATHER
// Movies played straight from their source, and NOAA SWPC's daily solar activity summary
// (only when the station was set up to use space weather from the internet)
var SPACE_MOVIES = {
	_sdo: { url: 'https://sdo.gsfc.nasa.gov/assets/img/latest/mpeg/latest_1024_211193171.mp4', title: '211-193-171 Ångstroms SDO 36-Hour Imagery', label: 'The Sun in three extreme ultraviolet wavelengths' },
	latestWSAENLIL: { url: 'https://www.universemonitor.com/files/noaa/enlil/latest/enlil-7days.mp4', label: 'WSA-ENLIL solar wind prediction, 7 days', fit: 'contain' },
	latestAURORAFORCST: { url: 'https://www.universemonitor.com/files/noaa/aurora/latest/aurora_both_1day.mp4', label: 'Aurora forecast, both hemispheres, last day', fit: 'contain' }
};
function spaceMovieUrl(m) { return m.url + '?t=' + Math.floor(Date.now() / 900000); }
function spaceMovieTile(key, title)
{
	var m = SPACE_MOVIES[key];
	return '<a href="' + esc(m.url) + '" target="_blank" rel="noopener" title="Open the movie full size">' +
		'<div class="media"><video data-movie="' + esc(key) + '" muted loop autoplay playsinline preload="auto"' + (m.fit ? ' style="object-fit:' + m.fit + '"' : '') + ' aria-label="' + esc(m.label) + '" src="' + esc(spaceMovieUrl(m)) + '"></video></div>' +
		'<h2 class="h3">' + esc(title || m.title) + '</h2></a>';
}
function renderSpace(bust)
{
	var s = config.categories.solar, net = window.LAB_SPACENET === true;
	main.innerHTML =
	'<header class="page-head"><h1 class="display">Space weather</h1><p class="lede">The Sun in several wavelengths, plus the forecasts for aurora and geomagnetic storms. Choose an image to step through its history.</p></header>' +
	(net ? '<div class="bul-panel" id="swNet"><h2 class="h3" style="margin-top:0">Latest images from the internet</h2>' +
		'<p class="muted" style="margin-top:0">From NASA SDO, GOES-18 SUVI (UW-SSEC) and NOAA SWPC. Nothing downloads by itself: press the button to fetch the newest images. This station needs internet access for it.</p>' +
		'<div class="reader-nav"><span class="muted" id="swNetMsg">' + (bust ? 'Updated just now.' : '') + '</span><button type="button" class="btn" id="swNetGo">Download the latest images</button></div></div>' : '') +
	(net ? '<div class="bul-panel sw-sum" id="swSum"><h2 class="h3" style="margin-top:0">Solar activity summary</h2><p class="muted">Loading NOAA’s latest summary…</p></div>' : '') +
	(s ? '<div class="gallery">' + (net ? spaceMovieTile('_sdo') : '') + Object.keys(s.data).map(function (k) {
		if (net && SPACE_MOVIES[k]) return spaceMovieTile(k, s.data[k].title);
		return '<a href="#/imagery/solar/' + enc(k) + '"><div class="media"><img loading="lazy" alt="" src="' + API.img('solar', k, 480) + (bust ? '&_=' + bust : '') + '" onerror="labNoThumb(this)"></div><h2 class="h3">' + esc(s.data[k].title) + '</h2></a>';
	}).join('') + '</div>' : '<p class="empty">No space weather products are configured.</p>');
	// the movies are remade through the day; fetch the newest copies every 15 minutes while the page is open
	if (net) { every(900000, function () { document.querySelectorAll('video[data-movie]').forEach(function (v) { var u = spaceMovieUrl(SPACE_MOVIES[v.dataset.movie]); if (v.src != u) { v.src = u; v.play().catch(function () {}); } }); }); every(1800000, swSummary); }
	var go = document.getElementById('swNetGo');
	if (!go) return;
	go.addEventListener('click', function () {
		var msg = document.getElementById('swNetMsg');
		go.disabled = true; msg.textContent = 'Downloading, this takes up to a minute…';
		fetch('../spaceweather-fetch.php', { method: 'POST', cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (r) {
			if (!r.ok && r.error) { msg.textContent = r.error; go.disabled = false; return; }
			var parts = [];
			if (r.saved && r.saved.length) parts.push(r.saved.length + ' new image' + (r.saved.length == 1 ? '' : 's'));
			if (r.fresh && r.fresh.length) parts.push(r.fresh.length + ' already up to date (under 10 minutes old)');
			if (r.failed && r.failed.length) parts.push(r.failed.length + ' could not be downloaded: ' + r.failed.join('; '));
			try { localStorage.setItem('labVideoBust', String(Date.now())); } catch (e) {}
			renderSpace(Date.now());
			var m2 = document.getElementById('swNetMsg');
			if (m2) {
				m2.textContent = parts.join('. ') + '. ';
				m2.insertAdjacentHTML('beforeend', '<button type="button" class="btn ghost" id="swNetReload">Refresh the page</button>');
				document.getElementById('swNetReload').addEventListener('click', function () { location.reload(); });
			}
		}).catch(function () { msg.textContent = 'The download did not work. Check that this station can reach the internet.'; go.disabled = false; });
	});
}

// NOAA SWPC's forecast discussion (updated twice a day): the solar activity summary and forecasts
function swSummary()
{
	var box = document.getElementById('swSum');
	if (!box) return;
	fetch('https://services.swpc.noaa.gov/text/discussion.txt', { cache: 'no-store' }).then(function (r) { if (!r.ok) throw r.status; return r.text(); }).then(function (t)
	{
		var issued = (/^:Issued:\s*(.+)$/m.exec(t) || [])[1] || '', html = '';
		t.replace(/\r/g, '').split(/\n\s*\n/).forEach(function (blk)
		{
			var lines = blk.split('\n').filter(function (l) { return l.trim() && !/^[:#]/.test(l); });
			if (!lines.length) return;
			var first = lines[0].trim(), m = /^\.(.+?)\.\.\.\s*(.*)$/.exec(first);
			if (lines.length == 1 && !m && first.length < 40) { html += '<h3>' + esc(first) + '</h3>'; return; }
			var sub = '';
			if (m) { sub = m[1].replace(/^24 hr Summary$/i, '24-hour summary'); lines[0] = m[2]; }
			var text = lines.join(' ').replace(/\s+/g, ' ').replace(/\.(?=[A-Z])/g, '. ').trim();
			if (text) html += '<p>' + (sub ? '<b>' + esc(sub) + ':</b> ' : '') + esc(text) + '</p>';
		});
		box.innerHTML = '<h2 class="h3" style="margin-top:0">Solar activity summary</h2>' +
			'<p class="muted" style="margin-top:0">NOAA Space Weather Prediction Center' + (issued ? ', issued ' + esc(issued) : '') + '</p>' + html;
	}).catch(function () { box.innerHTML = '<h2 class="h3" style="margin-top:0">Solar activity summary</h2><p class="muted">NOAA’s summary could not be loaded (it comes over the internet).</p>'; });
}

// ------------------------------------------------------------------ SKIPPED COLOUR IMAGES (Dec 2026)
// goesproc notes each color image (false color, GeoColor, GeoFusion) it could not make
// because band 2 and band 13 of a scan didn't pair up: one never arrived, or NOAA's
// rebroadcast stamped them with different times. ../skips.php collects those notes.
var SKIP_SAT = { goes19: 'GOES-19', goes18: 'GOES-18', goes16: 'GOES-16', goes17: 'GOES-17', himawari9: 'Himawari-9', himawari8: 'Himawari-8' };
var SKIP_PROD = { USRG_GeoColor: 'GeoColor', USRG_GeoFusion: 'GeoFusion', fc: 'false color', CUSTOMLUT_NIGHT: 'night color', USRG_ActiveFires: 'fires' };
function skipBand(c) { c = String(c || '').toUpperCase(); if (c == 'VS') return 'Band 2'; if (c == 'IR') return 'Band 13'; var m = /^C(?:H)?0*(\d+)$/.exec(c); return m ? 'Band ' + m[1] : c; }
function skipTime(t) { return t ? t.slice(11, 19) + ' UTC' : ''; }
function skipText(e)
{
	var sat = SKIP_SAT[e.satellite] || String(e.satellite || '').toUpperCase(), reg = e.region == 'FD' ? 'full disk' : String(e.region || '').toLowerCase();
	var prods = (e.products || []).map(function (p) { return SKIP_PROD[p] || p.replace(/^USRG_/, ''); }).join(', ');
	var d = Math.abs(e.diff_seconds || 0), gap = d >= 90 ? Math.round(d / 60) + ' minutes' : d + ' seconds';
	return {
		title: prods + ' not made, ' + sat + ' ' + reg,
		why: e.kind == 'missing'
			? skipBand(e.a) + ' for ' + skipTime(e.a_time) + ' arrived, but its matching band never did (reception gap).'
			: skipBand(e.a) + ' was stamped ' + skipTime(e.a_time) + ' but ' + skipBand(e.b) + ' ' + skipTime(e.b_time) + ', ' + gap + ' apart, so they could not be paired (a NOAA timestamp mismatch).',
		day: String(e.a_time || '').slice(0, 10)
	};
}
// amber notice beside the satellite buttons: skips in the last 6 hours
function skipAlerts()
{
	var box = document.getElementById('skipAlerts');
	if (!box) return;
	getJSON('../skips.php?days=0.25').then(function (d)
	{
		var list = (d && d.skips) || [], sig = JSON.stringify(list);
		if (box.dataset.sig == sig) return;
		box.dataset.sig = sig;
		if (!list.length) { box.innerHTML = ''; return; }
		box.innerHTML = '<button type="button" class="wx-alert-btn" aria-expanded="false" title="Color images goesproc could not make in the last 6 hours">' +
			'<span aria-hidden="true">⚠</span> ' + list.length + (list.length == 1 ? ' color image skipped' : ' color images skipped') + ' <span aria-hidden="true">▾</span></button>' +
			'<div class="wx-alert-drop" hidden>' + list.map(function (e)
			{
				var t = skipText(e);
				return '<details class="wx-alert"' + (list.length == 1 ? ' open' : '') + '><summary><b>' + esc(t.title) + '</b><span>' + esc(t.day) + '</span></summary><p>' + esc(t.why) + '</p></details>';
			}).join('') +
			'<p class="wx-alert-src">goesproc pairs band 2 and band 13 of each scan to make the color images. Last 7 days: <a href="#/receivers">Receivers page</a>.</p></div>';
		var btn = box.querySelector('.wx-alert-btn'), drop = box.querySelector('.wx-alert-drop');
		btn.addEventListener('click', function (ev) { ev.stopPropagation(); drop.hidden = !drop.hidden; btn.setAttribute('aria-expanded', !drop.hidden); });
		drop.addEventListener('click', function (ev) { ev.stopPropagation(); });
		if (!window._skipClose) { window._skipClose = true; document.addEventListener('click', function () { var b = document.querySelector('#skipAlerts .wx-alert-drop'); if (b && !b.hidden) b.previousElementSibling.click(); }); }
	}).catch(function () {});
}
// list on the Receivers page: last 7 days
function skipList()
{
	var box = document.getElementById('skipList');
	if (!box) return;
	getJSON('../skips.php?days=7').then(function (d)
	{
		var list = (d && d.skips) || [];
		box.innerHTML = '<h2 class="h3" style="margin-top:0">Color images skipped, last 7 days</h2>' +
			(list.length ? '<ul class="skip-items">' + list.map(function (e) { var t = skipText(e); return '<li><b>' + esc(t.day) + '</b> ' + esc(t.title) + '. <span class="muted">' + esc(t.why) + '</span></li>'; }).join('') + '</ul>'
				: '<p class="muted" style="margin:0">None. Every band 2 / band 13 pair matched up.</p>');
	}).catch(function () { box.innerHTML = ''; });
}

// ------------------------------------------------------------------ RECEIVERS
// small signal-quality gauge for each receiver (same scale as Dish alignment); taps open Dish alignment
function rxGaugeArc()
{
	var cx = 60, cy = 58, R = 46, a0 = Math.PI * 0.75, span = Math.PI * 1.5;
	var p = function (f) { var a = a0 + span * f; return (cx + R * Math.cos(a)).toFixed(2) + ' ' + (cy + R * Math.sin(a)).toFixed(2); };
	return 'M ' + p(0) + ' A ' + R + ' ' + R + ' 0 1 1 ' + p(1);
}
function rxGaugeHTML(id, target)
{
	var arc = rxGaugeArc();
	return '<a class="rx-gauge" href="#/align/' + enc(target || id) + '" title="Open Dish alignment" aria-label="Signal quality, open Dish alignment">' +
		'<svg viewBox="0 0 120 104"><defs><linearGradient id="rxG_' + id + '" x1="0" x2="1"><stop offset="0" stop-color="#F07A8A"/><stop offset=".5" stop-color="#F0B35A"/><stop offset="1" stop-color="#5FD3C6"/></linearGradient></defs>' +
		'<path d="' + arc + '" fill="none" stroke="rgba(134,168,255,.14)" stroke-width="9" stroke-linecap="round"/>' +
		'<path id="rxGv_' + id + '" class="v" d="' + arc + '" fill="none" stroke="url(#rxG_' + id + ')" stroke-width="9" stroke-linecap="round" pathLength="100" stroke-dasharray="0 100"/>' +
		'<text id="rxGn_' + id + '" x="60" y="64" text-anchor="middle">–</text><text x="60" y="80" text-anchor="middle" class="s">signal</text></svg></a>';
}
function rxGaugeSet(id, q, cls)
{
	var v = document.getElementById('rxGv_' + id), n = document.getElementById('rxGn_' + id); if (!v || !n) return;
	v.setAttribute('stroke-dasharray', q.toFixed(1) + ' 100');
	n.textContent = cls == 'ok' ? Math.round(q) + '%' : (cls == 'bad' ? 'off' : '0%');
	n.setAttribute('class', cls == 'ok' ? '' : 'dim');
}
function renderReceivers()
{
	main.innerHTML =
	'<header class="page-head"><h1 class="display">Receivers</h1><p class="lede">Two Raspberry Pi receivers decode the HRIT downlinks with goestools. Viterbi is the number of bit errors corrected in each packet, so lower means a cleaner signal.</p></header>' +
	'<div class="receivers">' + RECEIVERS.map(function (r) {
		return '<section><div class="rx-top"><div><h2 class="h2">' + esc(r.sat) + '</h2><p class="caption" style="margin:0" id="rxState_' + r.id + '">' + esc(r.where) + '</p></div>' + rxGaugeHTML(r.id) + '</div>' +
			'<div class="big-readings"><div><span>Viterbi per packet</span><b id="rxVit_' + r.id + '">–</b></div><div><span>Packets a second</span><b id="rxPps_' + r.id + '">–</b></div><div><span>Packets good</span><b id="rxOk_' + r.id + '">–</b></div></div>' +
			'<p class="muted" style="margin:0 0 4px;font-size:13px">Viterbi, last hour</p><svg class="spark" id="rxSpark_' + r.id + '" viewBox="0 0 100 40" preserveAspectRatio="none"><path class="a"/><path class="l"/></svg>' +
			'<dl class="facts" id="rxPi_' + r.id + '"></dl>' +
			'<div class="rx-sig"><p class="muted" style="margin:14px 0 6px;font-size:13px">Spectrum and waterfall <span id="rxSigNote_' + r.id + '"></span></p>' +
				'<div class="rx-sig-row"><div class="rx-sig-main"><canvas id="rxSpec_' + r.id + '" width="720" height="150"></canvas><canvas id="rxFall_' + r.id + '" width="720" height="140"></canvas>' +
				'<div class="rx-sig-axis muted" id="rxAxis_' + r.id + '"></div></div>' +
				'<div class="rx-sig-const"><canvas id="rxConst_' + r.id + '" width="160" height="160"></canvas><span class="muted">Constellation</span></div></div></div>' +
			'</section>';
	}).join('') + '</div>' +
	'<section class="bul-panel skip-list" id="skipList" style="margin-top:24px"></section>' +
	'<p style="margin-top:30px"><a href="../Ground-Station">Open the full ground station display</a></p>';

	every(5000, function ()
	{
		RECEIVERS.forEach(function (r)
		{
			getJSON(API.stats('goes', r.id)).then(function (g)
			{
				var st = rxState(g), d = g.decoder || {}, dm = g.demod || {};
				var s = document.getElementById('rxState_' + r.id); if (!s) return;
				s.innerHTML = '<span class="dot ' + st.cls + '" style="display:inline-block;margin-right:8px"></span>' + st.word + ', ' + esc(r.where) + (dm.frequency != null ? ', ' + fmt(dm.frequency) + ' Hz offset' : '');
				document.getElementById('rxVit_' + r.id).textContent = fmt(d.viterbiAvg);
				document.getElementById('rxPps_' + r.id).textContent = fmt(d.packetsPerSec);
				document.getElementById('rxOk_' + r.id).textContent = d.okPercent != null ? fmt(d.okPercent, 1) + '%' : '–';
				rxGaugeSet(r.id, d.packets > 0 && d.viterbiAvg != null ? Math.max(0, Math.min(100, (1100 - d.viterbiAvg) / 10)) : 0, st.cls);
			}).catch(function () {});
		});
	});
	// live spectrum, waterfall and constellation (test, Dec 2026): ../signal.php streams them
	// (Server-Sent Events) from goesrecv's sample publishers on each Pi; the Pis send nothing
	// unless this page is open
	var sigScale = {};
	RECEIVERS.forEach(function (r)
	{
		if (!window.EventSource) return;
		var es = new EventSource('../signal.php?stream=1&st=' + enc(r.id)), info = {}, avg = null;
		var note = function (t) { var n = document.getElementById('rxSigNote_' + r.id); if (n) n.textContent = t; };
		es.addEventListener('info', function (e) { info = JSON.parse(e.data); note(info.errors && info.errors.length ? '(' + info.errors.join('; ') + ')' : ''); });
		es.addEventListener('line', function (e)
		{
			var line = JSON.parse(e.data);
			avg = avg && avg.length == line.length ? avg.map(function (v, i) { return v * .6 + line[i] * .4; }) : line;
			rxSigDraw(r.id, { spectrum: avg, lines: [line], center: info.center, rate: info.rate }, sigScale);
		});
		es.addEventListener('const', function (e) { rxSigDraw(r.id, { const: JSON.parse(e.data) }, sigScale); });
		es.onerror = function () { if (es.readyState == 2) note('(not available)'); };
		pageCleanup.push(function () { es.close(); });
	});
	every(300000, skipList);
	every(30000, function ()
	{
		RECEIVERS.forEach(function (r)
		{
			getJSON(API.stats('history', r.id)).then(function (h)
			{
				var svg = document.getElementById('rxSpark_' + r.id); if (!svg || !h.viterbi || h.viterbi.length < 2) return;
				var v = h.viterbi.map(function (p) { return p[1]; }), max = Math.max.apply(null, v) * 1.2 || 1;
				var pts = v.map(function (y, i) { return (i * 100 / (v.length - 1)).toFixed(2) + ',' + (38 - 36 * y / max).toFixed(2); });
				svg.querySelector('.l').setAttribute('d', 'M' + pts.join(' L'));
				svg.querySelector('.a').setAttribute('d', 'M0,40 L' + pts.join(' L') + ' L100,40Z');
			}).catch(function () {});
			getJSON(API.stats('pi', r.id)).then(function (p)
			{
				var dl = document.getElementById('rxPi_' + r.id); if (!dl || !p.online) return;
				dl.innerHTML = '<dt>Pi temperature</dt><dd>' + fmt(p.temp, 1) + ' °C</dd><dt>Pi processor</dt><dd>' + fmt(p.cpu) + '%</dd>' +
					'<dt>Pi memory</dt><dd>' + fmt(p.memPct) + '%</dd><dt>Running for</dt><dd>' + uptime(p.uptime) + '</dd>';
			}).catch(function () {});
		});
	});
}
function rxSigPal(v)
{
	var st = [[8, 10, 40], [30, 70, 200], [250, 235, 110], [255, 160, 0], [205, 25, 20]], p = Math.max(0, Math.min(.999, v)) * (st.length - 1), i = Math.floor(p), f = p - i;
	return 'rgb(' + [0, 1, 2].map(function (k) { return Math.round(st[i][k] + (st[i + 1][k] - st[i][k]) * f); }).join(',') + ')';
}
function rxSigDraw(id, d, scale)
{
	var sc = document.getElementById('rxSpec_' + id), fc = document.getElementById('rxFall_' + id), cc = document.getElementById('rxConst_' + id), note = document.getElementById('rxSigNote_' + id);
	if (!sc) return;
	if (d.errors) note.textContent = d.errors.length && !d.spectrum ? '(' + d.errors[0] + ')' : '';
	if (d.spectrum && d.spectrum.length)
	{
		var v = d.spectrum, sorted = v.slice().sort(function (a, b) { return a - b; });
		var lo = sorted[Math.floor(v.length * .05)] - 2, hi = sorted[v.length - 1] + 2, s = scale[id];
		s = scale[id] = s ? { lo: s.lo * .8 + lo * .2, hi: s.hi * .8 + hi * .2 } : { lo: lo, hi: hi };
		var x = sc.getContext('2d'), W = sc.width, H = sc.height;
		x.fillStyle = '#05070f'; x.fillRect(0, 0, W, H);
		x.strokeStyle = 'rgba(255,255,255,.07)'; x.fillStyle = 'rgba(255,255,255,.35)'; x.font = '10px sans-serif';
		for (var g = 0; g <= 4; g++) { var yy = Math.round(g * H / 4) + .5; x.beginPath(); x.moveTo(0, yy); x.lineTo(W, yy); x.stroke(); x.fillText((s.hi - g * (s.hi - s.lo) / 4).toFixed(0) + ' dB', 4, Math.min(H - 3, yy + 11)); }
		x.strokeStyle = '#4fd8ff'; x.lineWidth = 1.2; x.beginPath();
		v.forEach(function (p, i) { var X = i / (v.length - 1) * W, Y = H - (p - s.lo) / (s.hi - s.lo) * H; i ? x.lineTo(X, Y) : x.moveTo(X, Y); });
		x.stroke();
		var f = fc.getContext('2d'), rows = d.lines && d.lines.length ? d.lines : [v];
		rows.forEach(function (row)                                    // oldest first, each scrolls the waterfall down 1 px
		{
			f.drawImage(fc, 0, 1);
			var step = Math.max(1, Math.floor(row.length / fc.width)), w = fc.width / (row.length / step);
			for (var i = 0, px = 0; i < row.length; i += step, px++) { f.fillStyle = rxSigPal((row[i] - s.lo) / (s.hi - s.lo)); f.fillRect(px * w, 0, w + 1, 1); }
		});
		var ax = document.getElementById('rxAxis_' + id);
		if (ax) ax.innerHTML = d.rate && d.center ? '<span>' + (d.center - d.rate / 2e6).toFixed(3) + ' MHz</span><span>' + d.center.toFixed(1) + ' MHz</span><span>' + (d.center + d.rate / 2e6).toFixed(3) + ' MHz</span>'
			: '<span>low</span><span>' + (d.center ? d.center.toFixed(1) + ' MHz' : 'centre') + '</span><span>high</span>';
	}
	if (!d.const) return;
	var c = cc.getContext('2d'), C = cc.width;
	c.fillStyle = '#05070f'; c.fillRect(0, 0, C, C);
	c.strokeStyle = 'rgba(255,255,255,.12)'; c.beginPath(); c.moveTo(C / 2, 0); c.lineTo(C / 2, C); c.moveTo(0, C / 2); c.lineTo(C, C / 2); c.stroke();
	{ c.fillStyle = '#3cff5a'; d.const.forEach(function (p) { c.fillRect(C / 2 + p[0] / 128 * C / 2 - 1, C / 2 - p[1] / 128 * C / 2 - 1, 2, 2); }); }
}
function uptime(s) { if (!s) return '–'; var d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600); return (d ? d + (d == 1 ? ' day ' : ' days ') : '') + h + (h == 1 ? ' hour' : ' hours'); }

// ------------------------------------------------------------------ LOCAL SETTINGS
// The same location profiles as the classic site's Local Settings page (cookies
// "localSettings" and "selectedProfile"), so a profile saved on either site is used by both.
var PROFILE_KEYS = ['city', 'lat', 'lon', 'orig', 'radarCode', 'rwrOrig', 'stateAbbr', 'timezone', 'wxZone'];
function readProfiles()
{
	return (vgGetCookie('localSettings') || '').split('~').map(function (p) {
		var v = p.split('!'); if (v.length != 9) return null;
		var o = {}; PROFILE_KEYS.forEach(function (k, i) { o[k] = v[i]; }); return o;
	}).filter(Boolean);
}
function saveProfiles(list) { vgSetCookie('localSettings', list.map(function (o) { return PROFILE_KEYS.map(function (k) { return String(o[k] || '').replace(/[!~]/g, ''); }).join('!'); }).join('~')); }
var settingsNote = '';   // message carried over when Save moves to a new profile
function renderSettings()
{
	main.innerHTML = '<header class="page-head"><h1 class="display">Local settings</h1><p class="lede">Where you are, for the local forecast, radar and weather roundup, and the look of the classic site. Saved in this browser only, and shared with the classic site\'s Local Settings.</p></header><div id="setBody"><p class="caption">Loading…</p></div>';
	// the server fills in the station's own profile (number 0) the first time
	fetch('../dataHandler.php?type=preload', { cache: 'no-store' }).catch(function () {}).then(function () {
		var profiles = readProfiles(), sel = parseInt(vgGetCookie('selectedProfile'), 10) || 0;
		if (config.showEmwinInfo === false || !profiles.length) {
			document.getElementById('setBody').innerHTML = '<section class="bul-panel"><h2 class="h3" style="margin-top:0">Location</h2><p style="margin:0">' +
				(config.showEmwinInfo === false
					? 'Not available yet: the choices for location (NWS offices, forecast zones, cities, radar regions) come from the EMWIN bulletins this station receives, and none have arrived yet. Once the receiver is decoding a signal, this section fills in within a few minutes. The classic site\'s Local Settings page works the same way.'
					: 'This browser did not keep the station\'s location settings. Check that cookies are allowed for this site, then reload.') +
				'</p></section>';
			themeCard(document.getElementById('setBody'), true); return;
		}
		if (sel >= profiles.length) sel = 0;
		var p = profiles[sel], locked = sel == 0;
		function field(id, label, input) { return '<label class="set-row"><span>' + label + '</span>' + input + '</label>'; }
		function selectEl(id) { return '<select id="set_' + id + '"><option value="' + esc(p[id]) + '">' + esc(p[id] || '…') + '</option></select>'; }
		document.getElementById('setBody').innerHTML = (
			'<section class="bul-panel"><h2 class="h3" style="margin-top:0">Location</h2>' +
			'<div class="reader-nav" style="margin-bottom:14px"><label class="set-row" style="margin:0"><span>Profile</span><select id="set_profile">' + profiles.map(function (o, i) {
				return '<option value="' + i + '"' + (i == sel ? ' selected' : '') + '>' + esc(i == 0 ? 'Ground station defaults' : (o.city ? titleCaseKeep(o.city.toLowerCase().replace(/\b\w/g, function (c) { return c.toUpperCase(); })) : o.wxZone) + ', ' + o.stateAbbr) + '</option>';
			}).join('') + '</select></label>' +
			'<span><button type="button" class="btn ghost" id="set_add"' + (profiles.length >= 10 ? ' disabled' : '') + '>Add a profile</button> <button type="button" class="btn ghost" id="set_del"' + (locked ? ' disabled' : '') + '>Delete</button></span></div>' +
			(locked ? '<p class="muted">These are the station\'s own settings. Change anything and press <b>Save</b>: your changes are kept as a new profile of your own, and the station\'s settings stay as they are.</p>' : '') +
			field('timezone', 'Time zone', selectEl('timezone')) +
			field('radarCode', 'Radar region', selectEl('radarCode')) +
			field('stateAbbr', 'State or territory', selectEl('stateAbbr')) +
			field('lat', 'Latitude', '<input id="set_lat" value="' + esc(p.lat) + '" style="width:8em">') +
			field('lon', 'Longitude', '<input id="set_lon" value="' + esc(p.lon) + '" style="width:8em">') +
			field('orig', 'NWS office', selectEl('orig')) +
			field('wxZone', 'Forecast zone', selectEl('wxZone')) +
			field('rwrOrig', 'NWS office (weather roundup)', selectEl('rwrOrig')) +
			field('city', 'City (weather roundup)', selectEl('city')) +
			'<div class="reader-nav" style="margin-top:16px"><span class="muted" id="set_msg">' + esc(settingsNote) + '</span><button type="button" class="btn" id="set_save">Save</button></div>' +
			'</section>');
		themeCard(document.getElementById('setBody'));

		function fill(id, items, value) {
			var s = document.getElementById('set_' + id); if (!s) return;
			s.innerHTML = items.map(function (it) { return '<option value="' + esc(it[0]) + '">' + esc(it[1]) + '</option>'; }).join('');
			s.value = value; if (s.value != value && value) s.insertAdjacentHTML('afterbegin', '<option value="' + esc(value) + '" selected>' + esc(value) + '</option>');
		}
		function zones(orig) { getJSON('../dataHandler.php?type=settings&dropdown=wxZone&orig=' + encodeURIComponent(orig)).then(function (z) { fill('wxZone', z.map(function (x) { return [x.wxZone, x.wxZone + ' - ' + x.city]; }), p.wxZone); }).catch(function () {}); }
		function cities(rwr) { getJSON('../dataHandler.php?type=settings&dropdown=city&rwrOrig=' + encodeURIComponent(rwr)).then(function (c) { fill('city', c.map(function (x) { return [x, x.toLowerCase().replace(/\b\w/g, function (m) { return m.toUpperCase(); })]; }), p.city); }).catch(function () {}); }
		getJSON('../dataHandler.php?type=settings&dropdown=general').then(function (g) {
			fill('timezone', (g.timezone || []).map(function (x) { return [x, x]; }), p.timezone);
			fill('radarCode', (g.radar || []).map(function (x) { return [x, x]; }), p.radarCode);
			fill('stateAbbr', (g.stateAbbr || []).map(function (x) { return [x, x]; }), p.stateAbbr);
			fill('orig', (g.orig || []).map(function (x) { return [x.orig + x.state, x.state + ' - ' + x.orig]; }), p.orig);
			fill('rwrOrig', (g.rwrOrig || []).map(function (x) { return [x.orig + x.state, x.state + ' - ' + x.orig]; }), p.rwrOrig);
		}).catch(function () {});
		zones(p.orig); cities(p.rwrOrig);
		document.getElementById('set_orig').addEventListener('change', function () { zones(this.value); });
		document.getElementById('set_rwrOrig').addEventListener('change', function () { cities(this.value); });
		document.getElementById('set_profile').addEventListener('change', function () { vgSetCookie('selectedProfile', this.value); renderSettings(); });
		document.getElementById('set_add').addEventListener('click', function () {
			profiles.push(JSON.parse(JSON.stringify(p))); saveProfiles(profiles); vgSetCookie('selectedProfile', profiles.length - 1); renderSettings();
		});
		document.getElementById('set_del').addEventListener('click', function () {
			if (locked || !confirm('Delete this location profile?')) return;
			profiles.splice(sel, 1); saveProfiles(profiles); vgSetCookie('selectedProfile', 0); renderSettings();
		});
		settingsNote = '';
		document.getElementById('set_save').addEventListener('click', function () {
			var keys = ['timezone', 'radarCode', 'stateAbbr', 'orig', 'wxZone', 'rwrOrig', 'city', 'lat', 'lon'], o = {}, changed = false;
			PROFILE_KEYS.forEach(function (k) { o[k] = p[k]; });
			keys.forEach(function (k) { o[k] = document.getElementById('set_' + k).value.trim(); if (o[k] != String(p[k] || '')) changed = true; });
			var msg = document.getElementById('set_msg');
			if (locked && !changed) { msg.textContent = 'Nothing changed. These are the station\'s own settings.'; return; }
			// the station's own profile stays as it is; changes to it become a new profile
			if (locked) {
				if (profiles.length >= 10) { msg.textContent = 'You have 10 profiles already. Delete one, then save again.'; return; }
				profiles.push(o); sel = profiles.length - 1; vgSetCookie('selectedProfile', sel);
			} else profiles[sel] = o;
			saveProfiles(profiles);
			// the server checks the profile and resets it if something is not valid
			fetch('../dataHandler.php', { cache: 'no-store' }).then(function () {
				var back = readProfiles()[sel];
				settingsNote = back && back.wxZone == o.wxZone ? (locked ? 'Saved as a new profile. ' : 'Saved. ') + 'Weather and radar pages now use this place.' : 'The station could not use those settings, so they were reset.';
				if (locked) renderSettings(); else { msg.textContent = settingsNote; settingsNote = ''; }
			});
		});
	});
}
// the classic site's theme (the Lab has one look)
function themeCard(root, alone)
{
	root.insertAdjacentHTML('beforeend', '<section class="bul-panel"><h2 class="h3" style="margin-top:0">Classic site theme</h2><p class="muted" style="margin-top:0">How the classic view looks in this browser.</p><select id="set_theme" aria-label="Classic site theme"><option>…</option></select> <a href="../" class="btn ghost">Open the classic view</a></section>');
	getJSON('../dataHandler.php?type=settings&dropdown=theme').then(function (t) {
		var s = document.getElementById('set_theme'); if (!s) return;
		s.innerHTML = Object.keys(t).map(function (k) { return '<option value="' + esc(k) + '">' + esc(t[k]) + '</option>'; }).join('');
		s.value = vgGetCookie('selectedTheme') || config.theme || '';
		s.addEventListener('change', function () { vgSetCookie('selectedTheme', s.value); });
	}).catch(function () {});
}

// ------------------------------------------------------------------ router
function renderCredits()
{
	main.innerHTML = '<header class="page-head"><h1 class="display">Credits</h1><p class="lede">The people, satellites, data and open source software behind this ground station.</p></header><div class="credit-grid" id="creditGrid"></div>';
	var grid = document.getElementById('creditGrid');
	function entry(it) {
		return '<div class="credit-item"><div class="credit-name">' + (it.link ? '<a href="' + esc(it.link) + '" target="_blank" rel="noopener">' + esc(it.name) + '</a>' : esc(it.name)) +
			(it.by ? ' <span class="muted">' + esc(it.by) + '</span>' : '') + '</div>' + (it.text ? '<div class="caption">' + esc(it.text) + '</div>' : '') + '</div>';
	}
	(window.CREDITS || []).forEach(function (sec) {
		grid.insertAdjacentHTML('beforeend', '<section class="bul-panel"><h2 class="h3" style="margin-top:0">' + esc(sec.title) + '</h2>' + sec.items.map(entry).join('') + '</section>');
	});
	grid.insertAdjacentHTML('beforeend', '<section class="bul-panel" id="creditPeople"><h2 class="h3" style="margin-top:0">Contributors and beta testers</h2><p class="caption">Loading…</p></section>');
	fetch('../credits.php', { cache: 'no-store' }).then(function (r) { return r.json(); }).catch(function () { return { people: [] }; }).then(function (d) {
		var box = document.getElementById('creditPeople'); if (!box) return;
		var people = (d && d.people) || [];
		box.innerHTML = '<h2 class="h3" style="margin-top:0">Contributors and beta testers</h2>' +
			(people.length ? people.map(function (p) { return entry({ name: p.name, by: p.by, text: p.text, link: p.link }); }).join('') : '<p class="caption">Thank you to everyone who has tested, reported problems and shared ideas.</p>') +
			'<p class="caption" style="margin-top:14px">Found a problem or have an idea? <a href="https://github.com/creinemann/USRadioguy_GOESTOOLS_Groundstation/issues" target="_blank" rel="noopener">Open an issue on GitHub</a>.</p>';
	});
}

// ------------------------------------------------------------------ DISH ALIGNMENT (Nov 2026)
// Live goesrecv numbers from ../align.php (Server-Sent Events, 5 a second), laid out for
// pointing a dish: big quality gauge, peak hold, rising/falling, optional tone.
var pageCleanup = [];
function alignQuality(r)
{
	// Viterbi errors per packet -> 0-100 %: about 100 or less is excellent, 1100+ is no usable signal
	if (!r || !r.packets || r.vit == null) return 0;
	return Math.max(0, Math.min(100, (1100 - r.vit) / 10));
}
function renderAlign(which)
{
	if (!RECEIVERS.length) { main.innerHTML = '<p class="empty">No receivers are set up for this station.</p>'; return; }
	var rx = RECEIVERS.find(function (r) { return r.id == which; }) || RECEIVERS[0];
	main.innerHTML =
	'<div class="al">' +
	'<header class="al-head"><div><h1 class="display">Dish alignment</h1><p class="al-sub">Live from goesrecv · updates 5 times a second</p></div>' +
	'<div class="al-seg">' + RECEIVERS.map(function (r) { return '<a href="#/align/' + enc(r.id) + '"' + (r.id == rx.id ? ' class="on"' : '') + '>' + esc(r.sat || r.id) + ' Pi</a>'; }).join('') + '</div></header>' +
	'<div class="al-grid">' +
	'<section class="al-card al-hero"><div class="al-lock" id="alLock"><i></i><span>CONNECTING</span></div>' +
	'<div class="al-gauge"><svg viewBox="0 0 400 344"><defs><linearGradient id="alG" x1="0" x2="1"><stop offset="0" stop-color="#F07A8A"/><stop offset=".5" stop-color="#F0B35A"/><stop offset="1" stop-color="#5FD3C6"/></linearGradient></defs>' +
	'<path id="alTrk" fill="none" stroke="rgba(134,168,255,.12)" stroke-width="22" stroke-linecap="round"/>' +
	'<path id="alVal" fill="none" stroke="url(#alG)" stroke-width="22" stroke-linecap="round" pathLength="100" stroke-dasharray="0 100"/>' +
	'<g id="alTicks" stroke="rgba(230,232,242,.35)" stroke-width="2"></g><g id="alPeak"></g></svg>' +
	'<div class="al-read"><div class="al-big"><span id="alNum">–</span><small>%</small></div><div class="al-cap">Signal quality</div>' +
	'<div class="al-delta" id="alDelta">&nbsp;</div><div class="al-peakrow" id="alPeakTxt">&nbsp;</div></div></div>' +
	'<div class="al-hint">Turn the dish slowly. When the number falls after the peak, ease back to the gold marker.</div>' +
	'<div class="al-btns"><button class="al-btn" id="alTone">&#128264; Tone off</button><button class="al-btn" id="alReset">&#8634; Reset peak</button><button class="al-btn" id="alWake">&#9788; Keep screen on</button></div></section>' +
	'<div class="al-side"><section class="al-card"><h3><span>Receiver</span><span>' + esc(rx.sat || rx.id) + ' · 1694.1 MHz</span></h3>' +
	'<div class="al-tiles">' +
	'<div class="al-tile"><div class="k">Viterbi errors</div><div class="v"><span id="alVit">–</span> <small>bits/packet</small></div><div class="bar"><i id="alVitBar"></i></div></div>' +
	'<div class="al-tile"><div class="k">Reed-Solomon fixes</div><div class="v"><span id="alRs">–</span> <small>per packet</small></div><div class="bar"><i id="alRsBar"></i></div></div>' +
	'<div class="al-tile"><div class="k">Packets good</div><div class="v"><span id="alOk">–</span><small>%</small></div><div class="bar"><i id="alOkBar"></i></div></div>' +
	'<div class="al-tile"><div class="k">Frequency offset</div><div class="v"><span id="alFreq">–</span> <small>Hz</small></div><div class="bar"><i id="alFreqBar" class="blue"></i></div></div>' +
	'</div><div class="al-foot" id="alFoot">&nbsp;</div></section>' +
	'<section class="al-card"><h3><span>Last 2 minutes</span><span class="gold" id="alTrendPeak"></span></h3>' +
	'<svg class="al-spark" id="alSpark" viewBox="0 0 600 150" preserveAspectRatio="none"><defs><linearGradient id="alF" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="rgba(95,211,198,.35)"/><stop offset="1" stop-color="rgba(95,211,198,0)"/></linearGradient></defs>' +
	'<line id="alSpPeak" x1="0" x2="600" stroke="#F0B35A" stroke-dasharray="6 6" stroke-width="2" style="display:none"/><path id="alSpA" fill="url(#alF)"/><path id="alSpL" fill="none" stroke="#5FD3C6" stroke-width="3" vector-effect="non-scaling-stroke"/></svg>' +
	'<div class="al-foot al-ends"><span>2 min ago</span><span>now</span></div></section></div></div>' +
	'<p class="caption" style="margin-top:18px">Signal quality is worked out from goesrecv’s Viterbi error count: about 100 errors a packet or fewer reads 100%, 1,100 or more reads 0%. <a href="#/receivers">Receiver details</a></p></div>';

	// gauge geometry: a 270-degree arc
	var cx = 200, cy = 196, R = 160, a0 = Math.PI * 0.75, span = Math.PI * 1.5;
	function pt(f, r) { var a = a0 + span * f; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
	var s0 = pt(0, R), s1 = pt(1, R), arc = 'M ' + s0[0] + ' ' + s0[1] + ' A ' + R + ' ' + R + ' 0 1 1 ' + s1[0] + ' ' + s1[1];
	document.getElementById('alTrk').setAttribute('d', arc); document.getElementById('alVal').setAttribute('d', arc);
	var tk = ''; for (var i = 0; i <= 10; i++) { var a = pt(i / 10, 140), b = pt(i / 10, 128); tk += '<line x1="' + a[0] + '" y1="' + a[1] + '" x2="' + b[0] + '" y2="' + b[1] + '"/>'; }
	document.getElementById('alTicks').innerHTML = tk;

	var $ = function (id) { return document.getElementById(id); };
	var ema = null, peak = null, peakAt = 0, hist = [], last = null, live = false, es = null, poll = null, tone = null, wake = null;

	function setPeak(q)
	{
		var g = $('alPeak'); if (!g) return;
		if (q == null) { g.innerHTML = ''; return; }
		var p = pt(q / 100, 186), i = pt(q / 100, 134);
		g.innerHTML = '<line x1="' + p[0] + '" y1="' + p[1] + '" x2="' + i[0] + '" y2="' + i[1] + '" stroke="#F0B35A" stroke-width="5" stroke-linecap="round"/><circle cx="' + p[0] + '" cy="' + p[1] + '" r="7" fill="#F0B35A"/>';
	}
	function bar(id, pct, cls) { var b = $(id); if (!b) return; b.style.width = Math.max(0, Math.min(100, pct)) + '%'; b.className = cls || ''; }
	function update(r)
	{
		if (!$('alNum')) return;
		last = r;
		var q = alignQuality(r);
		ema = ema == null ? q : ema + 0.35 * (q - ema);
		var now = Date.now();
		hist.push([now, ema]); while (hist.length && hist[0][0] < now - 120000) hist.shift();
		if (r.locked && (peak == null || ema > peak)) { peak = ema; peakAt = now; setPeak(peak); }

		var lock = $('alLock');
		lock.className = 'al-lock ' + (!r.online ? 'off' : r.locked ? '' : 'bad');
		lock.querySelector('span').textContent = !r.online ? 'NO CONNECTION' : r.locked ? 'LOCKED' : 'NO LOCK';
		$('alNum').textContent = Math.round(ema);
		$('alVal').setAttribute('stroke-dasharray', ema.toFixed(1) + ' 100');

		// rising / falling: compare with about 1.5 s ago
		var past = hist.find(function (h) { return h[0] >= now - 1600; }), d = past ? ema - past[1] : 0, dl = $('alDelta');
		if (!r.locked) { dl.textContent = 'Searching for the signal'; dl.className = 'al-delta warn'; }
		else if (d > 1.5) { dl.innerHTML = '&#9650; rising, keep going'; dl.className = 'al-delta up'; }
		else if (d < -1.5) { dl.innerHTML = '&#9660; falling' + (peak != null && ema < peak - 3 ? ', ease back toward the peak' : ''); dl.className = 'al-delta down'; }
		else { dl.textContent = 'steady'; dl.className = 'al-delta'; }
		$('alPeakTxt').innerHTML = peak != null ? 'Peak <b>' + Math.round(peak) + '%</b> · ' + Math.round((now - peakAt) / 1000) + ' s ago' : '&nbsp;';

		$('alVit').textContent = fmt(r.vit); bar('alVitBar', r.vit != null ? r.vit / 12 : 0, r.vit != null && r.vit > 600 ? 'bad' : r.vit != null && r.vit > 300 ? 'warn' : '');
		$('alRs').textContent = r.rs != null ? fmt(r.rs, 1) : '–'; bar('alRsBar', r.rs != null ? r.rs * 10 : 0, r.rs > 4 ? 'warn' : '');
		$('alOk').textContent = r.packets ? fmt(r.okPct, 1) : '–'; bar('alOkBar', r.okPct || 0, r.okPct < 95 ? 'warn' : '');
		$('alFreq').textContent = r.freq != null ? (r.freq > 0 ? '+' : '') + fmt(r.freq) : '–'; bar('alFreqBar', r.freq != null ? 50 + r.freq / 40 : 0, 'blue');
		$('alFoot').textContent = (r.gain != null ? 'Gain ' + fmt(r.gain, 1) + ' dB · ' : '') + fmt(r.pps) + ' packets a second · ' + (live ? 'live' : 'checking every second');
		if (tone) tone.set(r.locked ? ema : 0);
	}
	function drawTrend()
	{
		var svg = $('alSpark'); if (!svg || hist.length < 2) return;
		var now = Date.now(), pts = hist.map(function (h) { return [(600 * (1 - (now - h[0]) / 120000)).toFixed(1), (150 - h[1] * 1.45).toFixed(1)]; });
		var d = 'M' + pts.map(function (p) { return p.join(' '); }).join(' L');
		$('alSpL').setAttribute('d', d); $('alSpA').setAttribute('d', d + ' L' + pts[pts.length - 1][0] + ' 150 L' + pts[0][0] + ' 150Z');
		var pl = $('alSpPeak');
		if (peak != null) { var y = 150 - peak * 1.45; pl.setAttribute('y1', y); pl.setAttribute('y2', y); pl.style.display = ''; $('alTrendPeak').textContent = '— peak ' + Math.round(peak) + '%'; }
		else { pl.style.display = 'none'; $('alTrendPeak').textContent = ''; }
	}

	// live feed, with a once-a-second fallback if streaming is blocked
	var url = '../align.php?st=' + encodeURIComponent(rx.id);
	function startPoll() { if (poll) return; live = false; poll = setInterval(function () { getJSON(url + '&once=1').then(update).catch(function () { update({ online: false, packets: 0 }); }); }, 1000); }
	if (window.EventSource)
	{
		es = new EventSource(url);
		var got = false;
		es.onmessage = function (e) { got = true; live = true; try { update(JSON.parse(e.data)); } catch (x) {} };
		setTimeout(function () { if (!got && $('alNum')) { if (es) es.close(); es = null; startPoll(); } }, 4000);
	}
	else startPoll();
	var tt = setInterval(drawTrend, 500); timers.push(tt);

	// tone: short beeps whose pitch rises with the signal
	$('alTone').onclick = function ()
	{
		if (tone) { tone.stop(); tone = null; this.innerHTML = '&#128264; Tone off'; this.classList.remove('acc'); return; }
		var AC = window.AudioContext || window.webkitAudioContext; if (!AC) { this.textContent = 'No sound on this browser'; return; }
		var ctx = new AC(), q = 0, alive = true;
		function beep()
		{
			if (!alive) return;
			if (q > 0)
			{
				var o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
				o.type = 'sine'; o.frequency.value = 300 + q * 9;
				g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
				o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.14);
			}
			setTimeout(beep, q > 0 ? 650 - q * 5 : 400);
		}
		tone = { set: function (v) { q = v; }, stop: function () { alive = false; ctx.close(); } };
		tone.set(last && last.locked ? ema : 0); beep();
		this.innerHTML = '&#128266; Tone on'; this.classList.add('acc');
	};
	$('alReset').onclick = function () { peak = null; setPeak(null); $('alPeakTxt').innerHTML = '&nbsp;'; };
	$('alWake').onclick = function ()
	{
		var btn = this;
		if (wake) { wake.release(); wake = null; btn.innerHTML = '&#9788; Keep screen on'; btn.classList.remove('acc'); return; }
		if (!('wakeLock' in navigator)) { btn.textContent = 'Not available here'; btn.title = 'Phones only allow this on a secure (https) address'; return; }
		navigator.wakeLock.request('screen').then(function (w) { wake = w; btn.innerHTML = '&#9788; Screen stays on'; btn.classList.add('acc'); w.addEventListener('release', function () { if (wake === w) { wake = null; btn.innerHTML = '&#9788; Keep screen on'; btn.classList.remove('acc'); } }); })
			.catch(function () { btn.textContent = 'Not allowed right now'; });
	};

	pageCleanup.push(function () { if (es) es.close(); if (poll) clearInterval(poll); if (tone) tone.stop(); if (wake) wake.release(); });
}

// ------------------------------------------------------------------ DCS
// GOES Data Collection System: river gauges, rain gauges and weather
// stations reporting through GOES. goesproc saves the platforms chosen
// here (../dcs.php); values are shown as the platform sent them.
var DCS_API = '../dcs.php';
var SHEF = {
	HG: 'River stage', HT: 'Tailwater', HP: 'Pool level', HM: 'Stage', HR: 'Stage', HL: 'Lake level', LS: 'Storage',
	QR: 'Flow', QT: 'Flow', PC: 'Rain (total)', PP: 'Rain', PN: 'Rain', PR: 'Rain rate',
	TA: 'Air temp', TX: 'Max temp', TN: 'Min temp', TW: 'Water temp', TD: 'Dew point', XR: 'Humidity',
	US: 'Wind speed', UD: 'Wind direction', UG: 'Wind gust', UP: 'Peak wind', PA: 'Pressure',
	SD: 'Snow depth', SW: 'Snow water', MW: 'Soil moisture', MS: 'Soil moisture', TV: 'Soil temp', TS: 'Soil temp',
	RW: 'Solar', RI: 'Solar', MT: 'Fuel temp', MM: 'Fuel moisture', UR: 'Peak wind direction', TD: 'Dew point', VB: 'Battery', BL: 'Battery', YL: 'Battery', WC: 'Conductivity', WP: 'pH', WO: 'Oxygen', WT: 'Turbidity'
};
function dcsTime(s) { return s ? Date.parse(s) / 1000 : 0; }
function dcsMissing(v) { return !isFinite(v) || v <= -9999 || v >= 99999; }

// SHEF-style ASCII reports: ":HG 14 #15 1.51 1.50 1.50 :BL 12.83"
// code, minutes before transmission of the newest value, # minutes between values,
// then values newest first. Returns null for other formats (pseudo-binary etc.).
function dcsParse(r)
{
	var t = (r.text || '').replace(/^[\s"]+/, '');
	if (t.charAt(0) != ':') return null;
	var tx = dcsTime(r.time), out = [];
	t.split(':').forEach(function (part)
	{
		var w = part.trim().split(/\s+/);
		if (!w[0] || !/^[A-Za-z][A-Za-z0-9_]*$/.test(w[0])) return;
		var code = w[0], i = 1, off = 0, step = 0;
		if (w.length > 2 && /^\d+$/.test(w[1])) { off = +w[1]; i = 2; }
		if (w[i] && w[i].charAt(0) == '#') { step = +w[i].slice(1) || 0; i++; }
		var vals = [];
		for (; i < w.length; i++) { var v = parseFloat(w[i]); if (isNaN(v) && !/^[M\/]+$/.test(w[i])) break; vals.push(dcsMissing(v) ? null : v); }
		if (!vals.length) return;
		out.push({ code: code, label: (code.length == 2 && SHEF[code.toUpperCase()]) || code,
			points: vals.map(function (v, k) { return { t: tx - (off + k * step) * 60, v: v }; }) });
	});
	return out.length ? out : null;
}
// Pseudo-binary B reports ("B1D@O|@O|...H"): B, group, reading age, then every
// value of the first sensor, then the second, ... 3 characters (18 bits, signed)
// each, newest first, then one battery character. The sensor order comes from
// the NWS HADS list (p.s = [[code, minutes between, offset, base, correction], ...]).
// Values assume 2 decimal places, as the NWS and SatDump do.
function dcsSix(c) { return c == '?' ? 63 : (c.charCodeAt(0) & 0x3f); }
function dcsPseudo(r, p)
{
	var t = (r.text || '').replace(/^[\s"`]+/, ''), sensors = (p && p.s) || [];
	var m = t.match(/^B([1-4C])(.)/);
	if (!m || !sensors.length) return null;
	var body = t.slice(3).split(' ')[0];
	var battery = null;
	if (m[1] != 'C' && body.length % 3 == 1) { battery = dcsSix(body.slice(-1)) * 0.234 + 10.6; body = body.slice(0, -1); }
	var isBatt = function (sn) { return /^(VB|YB|BL)/.test(sn[0]); };
	var tries = [sensors, sensors.filter(function (sn) { return !isBatt(sn); })], list = null;
	for (var i = 0; i < tries.length && !list; i++) if (tries[i].length && body.length && body.length % (3 * tries[i].length) == 0) list = tries[i];
	if (!list) return null;
	var per = body.length / 3 / list.length, tx = dcsTime(r.time), age = dcsSix(m[2]), out = [];
	list.forEach(function (sn, k)
	{
		var pts = [];
		for (var j = 0; j < per; j++)
		{
			var c = body.substr((k * per + j) * 3, 3), v = null;
			if (c != '///' && c.length == 3)
			{
				var n = (dcsSix(c[0]) << 12) | (dcsSix(c[1]) << 6) | dcsSix(c[2]);
				if (n & 0x20000) n -= 0x40000;
				// -131072 (the lowest 18-bit value) and -99999 mark a missing reading
				v = (n == -131072 || n == -99999) ? null : n / 100;
			}
			pts.push({ t: tx - (age + j * (sn[1] || 0)) * 60, v: v });
		}
		var code = sn[0].substr(0, 2), same = list.filter(function (x) { return x[0] == sn[0]; }).length > 1;
		var nth = list.slice(0, k + 1).filter(function (x) { return x[0] == sn[0]; }).length;
		out.push({ code: sn[0] + (same ? '#' + nth : ''), label: (SHEF[code] || sn[0]) + (same && nth > 1 ? ' (' + nth + ')' : ''), points: pts, coded: true });
	});
	if (battery != null && !out.some(function (o) { return /^(VB|YB|BL)/.test(o.code); }))
		out.push({ code: 'BATT', label: 'Battery', points: [{ t: tx, v: Math.round(battery * 100) / 100 }], coded: true });
	return out;
}
// Plain number reports, one line per sensor in the HADS order (RAWS fire weather
// stations: "24.13 / 003 / 294 / 022 / ..."), or a table with an address and time
// header (Corps of Engineers: "CE72F20E 334145350 / 0246 0247 0244 0244 / ...").
// Values are used as sent, except the header tables' 4-digit fixed-point numbers.
function dcsNum(tok, fixed)
{
	if (/^[M\/]+$/.test(tok)) return null;
	var v = parseFloat(tok);
	if (!isFinite(v) || v <= -9999 || v >= 99999) return null;
	return fixed && /^-?\d{4,}$/.test(tok) ? v / 100 : v;
}
function dcsSeries(sn, vals, tx, k, list)
{
	var code = sn[0].substr(0, 2), same = list.filter(function (x) { return x[0] == sn[0]; }).length > 1;
	var nth = list.slice(0, k + 1).filter(function (x) { return x[0] == sn[0]; }).length;
	return { code: sn[0] + (same ? '#' + nth : ''), label: (SHEF[code] || sn[0]) + (same && nth > 1 ? ' (' + nth + ')' : ''), coded: true,
		points: vals.map(function (v, j) { return { t: tx - ((sn[2] || 0) + j * (sn[1] || 0)) * 60, v: v }; }) };
}
function dcsTable(r, p)
{
	var list = (p && p.s) || [];
	if (!list.length) return null;
	var lines = (r.text || '').replace(/\r/g, '').split('\n').map(function (x) { return x.trim().replace(/^["`]+/, ''); }).filter(Boolean);
	var fixed = false;
	if (lines.length && /^[0-9A-F]{8}\s+\d{6,11}$/i.test(lines[0])) { fixed = true; lines.shift(); }
	if (!lines.length || !lines.every(function (x) { return /^[-+\d.\sM\/]+$/.test(x); })) return null;
	var rows = lines.map(function (x) { return x.split(/\s+/); });
	if (rows.length > list.length && fixed) { var extra = rows.splice(list.length); extra.forEach(function (e) { rows[list.length - 1] = rows[list.length - 1].concat(e); }); }
	// one value per line with extra lines at the end (sensors the NWS doesn't list): read the listed ones
	if (rows.length > list.length && !fixed && rows.every(function (x) { return x.length == 1; })) rows = rows.slice(0, list.length);
	if (rows.length != list.length) return null;
	var tx = dcsTime(r.time);
	return list.map(function (sn, k) { return dcsSeries(sn, rows[k].map(function (t) { return dcsNum(t, fixed); }), tx, k, list); });
}
// Lines that start with the sensor code: "PC 31.72 31.72 ... / VB 12.2"
function dcsLabelled(r, p)
{
	var list = (p && p.s) || [], tx = dcsTime(r.time), out = [];
	var lines = (r.text || '').replace(/\r/g, '').split('\n').map(function (x) { return x.trim().replace(/^["`]+/, ''); }).filter(Boolean);
	if (!lines.length || !list.length) return null;
	for (var i = 0; i < lines.length; i++)
	{
		var w = lines[i].split(/\s+/), code = w[0].toUpperCase();
		if (!/^[A-Z]{2}$/.test(code) || w.length < 2) return null;
		var sn = list.filter(function (x) { return x[0].substr(0, 2) == code; })[0] || [code, 0, 0];
		var vals = w.slice(1).map(function (t) { return dcsNum(t, false); });
		if (vals.some(function (v, j) { return v == null && !/^[M\/]+$/.test(w[j + 1]); })) return null;
		out.push(dcsSeries(sn, vals, tx, 0, [sn]));
	}
	return out;
}
// USCRN climate stations (NOAA's Climate Reference Network): a long pseudo-binary
// report with no "B" header, two hourly observations, newest first. Per NCEI's USCRN
// Ingest Functional Specification each observation starts YEAR, JULIAN_DAY, ZTIME
// (end-of-hour UTC), LATITUDE, LONGITUDE, CRX_VN, then T160..T105, T260..T205,
// T360..T305: the three thermometers' 5-minute averages, newest first, x0.001 degC.
// NCEI's official 5-minute temperature averages them, leaving out one that disagrees.
// The other 5-minute sensors were located by matching reports against NCEI's own
// decoded 5-minute files for the same hours (Port Aransas TX and Necedah WI, 30 Nov 2026;
// six Alaska stations, 1 Dec 2026), separately for each datalogger layout: humidity, wetness,
// surface (infrared) temperature, wind at 1.5 m and solar radiation. Rain is worked
// out by NCEI from the gauge's weighing wires with its own filtering, so it isn't shown.
var USCRN_F = {
	XR:  { label: 'Humidity %',       f: function (n) { return n >= 0 && n <= 100500 ? Math.min(100, n / 1000) : null; } },
	TS:  { label: 'Surface temp °F',  f: function (n) { return n > -60000 && n < 80000 ? Math.round((n / 1000 * 1.8 + 32) * 10) / 10 : null; } },
	US:  { label: 'Wind mph',         f: function (n) { return n >= 0 && n < 10000 ? Math.round(n / 100 * 2.23694 * 10) / 10 : null; } },
	RW:  { label: 'Solar W/m²',       f: function (n) { return n >= -100 && n < 20000 ? Math.max(0, n / 10) : null; } },
	WET: { label: 'Wetness Ω (under 1000 = wet)', f: function (n) { return n >= 0 && n < 100000 ? n : null; } }
};
// where each sensor sits in one observation, by logger version and observation length;
// each layout was matched value for value against NCEI's published 5-minute data
var USCRN_LAYOUTS = [
	{ ver: 26, len: 272, at: { XR: 54,  WET: 114, TS: 201, US: 229, RW: 241 } },   // e.g. Necedah WI, Port Aransas TX
	{ ver: 24, len: 224, at: { XR: 54,  WET: 114, TS: 171, US: 199, RW: 211 } },   // Alaska: Fairbanks, Sitka, Metlakatla, Yakutat, Utqiagvik
	{ ver: 25, len: 328, at: { XR: 123, WET: 42,  TS: 77,  US: 198, RW: 210 } }    // Alaska: Gustavus
];
var USCRN_26 = ['XR', 'TS', 'US', 'RW', 'WET'];
// air temperature the way NCEI does it: the three thermometers averaged, but one that
// disagrees with the other two by more than 0.3 °C is left out
function uscrnAir(th)
{
	th = th.filter(function (x) { return x != null && x > -60000 && x < 60000; }).sort(function (a, b) { return a - b; });
	if (!th.length) return null;
	if (th.length == 3 && th[2] - th[0] > 300)
	{
		th = th[1] - th[0] <= th[2] - th[1] ? th.slice(0, 2) : th.slice(1);
		if (th[1] - th[0] > 300) return null;
	}
	return th.reduce(function (a, b) { return a + b; }, 0) / th.length / 1000;
}
function dcsUscrn(r, p)
{
	var t = (r.text || '').replace(/^[\s"`]+/, '');
	if (t.length < 126 || /^B[1-4C]/.test(t) || /[^\x3f-\x7f\/]/.test(t.slice(0, 126))) return null;
	var v = [];
	for (var i = 0; i + 3 <= t.length; i += 3)
	{
		var c = t.substr(i, 3);
		if (c.indexOf('/') >= 0) { v.push(null); continue; }
		var n = (dcsSix(c[0]) << 12) | (dcsSix(c[1]) << 6) | dcsSix(c[2]);
		v.push(n & 0x20000 ? n - 0x40000 : n);
	}
	function isHead(k) { return v[k] >= 2000 && v[k] <= 2100 && v[k + 1] >= 1 && v[k + 1] <= 366 && v[k + 2] >= 0 && v[k + 2] <= 2400 && v[k + 2] % 100 == 0 && v[k + 5] > 1000 && v[k + 5] < 9999; }
	if (!isHead(0) || (p && p.owner && p.owner != 'NOACRD' && Math.abs(v[3] / 1000 - p.lat) > 0.5)) return null;
	var starts = [0];
	for (var k = 6; k + 42 <= v.length; k++) if (isHead(k)) { starts.push(k); if (starts.length == 2) break; }
	// the other sensors are read only where the layout is confirmed (logger version and observation length)
	var lay = starts.length == 2 ? USCRN_LAYOUTS.filter(function (L) { return Math.floor(v[5] / 100) == L.ver && starts[1] == L.len; })[0] : null, full = !!lay;
	var temp = [], extra = USCRN_26.map(function () { return []; });
	starts.forEach(function (s0)
	{
		var end = Date.UTC(v[s0], 0, 1) / 1000 + (v[s0 + 1] - 1) * 86400 + (v[s0 + 2] / 100) * 3600;
		for (var j = 0; j < 12; j++)
		{
			var c = uscrnAir([v[s0 + 6 + j], v[s0 + 18 + j], v[s0 + 30 + j]]);
			temp.push({ t: end - j * 300, v: c == null ? null : Math.round((c * 1.8 + 32) * 10) / 10 });
			if (full) USCRN_26.forEach(function (code, q)
			{
				var n = v[s0 + lay.at[code] + j];
				extra[q].push({ t: end - j * 300, v: n == null ? null : USCRN_F[code].f(n) });
			});
		}
	});
	var out = [{ code: 'TA', label: 'Air temp °F', points: temp, coded: true, uscrn: true }];
	if (full) USCRN_26.forEach(function (code, q) { out.push({ code: code, label: USCRN_F[code].label, points: extra[q], coded: true, uscrn: true }); });
	return out;
}

// "No reading" markers: platforms send values like -9.9, -99 or -999 when a sensor has
// no data. Drop them, and drop values a sensor can't really have (negative oxygen,
// humidity, battery, rain, wind...). Air and soil temperatures keep real readings like -9.9.
var DCS_NEVER_NEG = /^(WO|WP|WC|WT|WV|XR|VB|BL|YL|PC|PP|PN|PR|US|UD|UG|UP|UR|RW|RI|RS|QR|QT|SD|SW|SF|MW|MS|MM|LS)/;
var DCS_AIR_TEMP = /^(TA|TX|TN|TD|MT|TV|TS)/;
function dcsClean(code, v)
{
	if (v == null || !isFinite(v)) return null;
	code = String(code).toUpperCase();
	var marker = [-9.9, -9.99, -99, -99.9, -99.99, -999, -999.9, -999.99, -9999].indexOf(Math.round(v * 100) / 100) >= 0;
	if (DCS_AIR_TEMP.test(code)) return v <= -99 ? null : v;
	if (marker) return null;
	if (DCS_NEVER_NEG.test(code) && v < 0) return null;
	if (/^TW/.test(code) && v < -2) return null;   // liquid water is never much below 0 °C
	return v;
}
// "BST" pseudo-binary (Sutron-style self-timed): after "BST" the values come grouped
// by time: one value per sensor, then the next reading of every sensor, and so on,
// newest first, sometimes with a battery character at the end. A group can hold more
// values than the NWS lists (extra sensors, "no reading" markers); the NWS sensors
// come first, in NWS order. The group size is found from the repeating pattern.
function dcsBst(r, p)
{
	var t = (r.text || '').replace(/^[\s"`]+/, ''), list = ((p && p.s) || []).filter(function (sn) { return !/^(VB|YB|BL)/.test(sn[0]); });
	if (!/^BS[A-Z]/.test(t) || !list.length) return null;
	var body = t.slice(3).split(' ')[0];
	var v = [];
	for (var i = 0; i + 3 <= body.length; i += 3)
	{
		var c = body.substr(i, 3), n = null;
		if (c.indexOf('/') < 0) { n = (dcsSix(c[0]) << 12) | (dcsSix(c[1]) << 6) | dcsSix(c[2]); if (n & 0x20000) n -= 0x40000; if (n == -131072 || n == -99999) n = null; }
		v.push(n);
	}
	var k = list.length, best = null, bestScore = Infinity;
	for (var w = k; w <= Math.min(12, v.length / 2); w++)
	{
		if (v.length % w) continue;
		// how smoothly the NWS columns change from one group to the next
		var sum = 0, cnt = 0;
		for (var col = 0; col < k; col++) for (var g = 0; g + w + col < v.length; g += w)
		{
			var a1 = v[g + col], a2 = v[g + w + col];
			if (a1 != null && a2 != null) { sum += Math.abs(a1 - a2) / (Math.abs(a1) + Math.abs(a2) + 50); cnt++; }
		}
		if (!cnt) continue;
		var score = sum / cnt;
		if (score < bestScore - 0.001) { bestScore = score; best = w; }
	}
	if (best == null || bestScore > 0.2) return null;
	var groups = v.length / best, tx = dcsTime(r.time);
	return list.map(function (sn, col)
	{
		var vals = [];
		for (var g = 0; g < groups; g++) { var n = v[g * best + col]; vals.push(n == null ? null : n / 100); }
		return dcsSeries(sn, vals, tx, col, list);
	});
}

// SensorGnome receivers relayed over GOES (NOAA/CO-OPS design, e.g. CC3007E6).
// Plain-text lines: "C,<unix time>,<clock state>,<correction>" every 10 minutes,
// "T<port>,<unix time>,<tag id hex>,<dBm>" for each CTT tag detection, and
// "Bye.<battery volts>,..." (or just "<volts>,...") to end the message.
function dcsSgLines(r) { return (r.text || '').replace(/\r/g, '').split(/\n|\s+(?=C,|T\d+,|Bye\.)/).map(function (x) { return x.trim().replace(/^["`]+/, ''); }).filter(Boolean); }
function dcsIsSg(r) { var l = dcsSgLines(r); return l.some(function (x) { return /^Bye\.[\d.]+,/.test(x); }) && l.some(function (x) { return /^(C|T\d+),\d{9,}/.test(x); }); }
function dcsSensorGnome(r)
{
	if (!dcsIsSg(r)) return null;
	var tx = dcsTime(r.time), bat = [], clk = [];
	dcsSgLines(r).forEach(function (l)
	{
		var m;
		if ((m = /^C,(\d+(?:\.\d+)?),(-?\d+),(-?\d+)/.exec(l))) clk.push({ t: Math.round(+m[1]), v: +m[2] });
		else if ((m = /^(?:Bye\.)?(\d{1,2}\.\d+),\d+,\d+,\d+/.exec(l)) || (m = /^(?:No messages[^\n]*?)(\d{1,2}\.\d+),/.exec(l))) bat.push({ t: tx, v: +m[1] });
	});
	var out = [];
	if (bat.length) out.push({ code: 'VB', label: 'Battery (volts)', sg: true, points: bat });
	if (clk.length) out.push({ code: 'CLK', label: 'Receiver clock state', sg: true, points: clk });
	return out.length ? out : null;
}
function dcsSgTags(reports)
{
	var seen = {}, out = [];
	reports.forEach(function (r)
	{
		dcsSgLines(r).forEach(function (l)
		{
			var m = /^T(\d+),(\d+(?:\.\d+)?),([0-9A-Fa-f]{6,10}),(-?\d+)/.exec(l);
			if (!m) return;
			var k = m[2] + m[3]; if (seen[k]) return; seen[k] = 1;
			out.push({ port: m[1], t: +m[2], id: m[3].toUpperCase(), rssi: +m[4] });
		});
	});
	return out.sort(function (a, b) { return b.t - a.t; });
}

function dcsValues(r, p)
{
	var out = dcsSensorGnome(r) || dcsParse(r) || dcsPseudo(r, p) || dcsBst(r, p) || dcsUscrn(r, p) || dcsLabelled(r, p) || dcsTable(r, p);
	if (out) out.forEach(function (sr) { sr.points.forEach(function (pt) { pt.v = dcsClean(sr.code, pt.v); }); });
	return out;
}
function dcsIsPseudo(r) { return /^B([1-4C]|S[A-Z])/.test((r.text || '').replace(/^[\s"`]+/, '')); }

function dcsFmt(v) { return v == null ? '–' : (Math.abs(v) >= 100 ? v.toFixed(1) : +v.toFixed(2)); }
function dcsName(p) { return p.name ? p.name.toLowerCase().replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }) : 'Platform ' + p.addr; }

var dcsShort = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' });
function dcsSpark(points, from)
{
	// one point per time (overlapping reports repeat readings), inside the chosen window
	var seen = {}, pts = points.filter(function (p) { if (p.v == null || (from && p.t < from) || seen[p.t]) return false; seen[p.t] = 1; return true; })
		.sort(function (a, b) { return a.t - b.t; });
	if (pts.length < 2) return '';
	var t0 = pts[0].t, t1 = pts[pts.length - 1].t || t0 + 1, lo = Infinity, hi = -Infinity;
	pts.forEach(function (p) { lo = Math.min(lo, p.v); hi = Math.max(hi, p.v); });
	var span = hi == lo ? 'steady at ' + dcsFmt(lo) : 'low ' + dcsFmt(lo) + ' · high ' + dcsFmt(hi);
	if (hi == lo) { hi += 1; lo -= 1; }
	var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + ((p.t - t0) / ((t1 - t0) || 1) * 300).toFixed(1) + ' ' + (56 - (p.v - lo) / (hi - lo) * 52).toFixed(1); }).join(' ');
	return '<svg class="dcs-spark" viewBox="0 0 300 60" preserveAspectRatio="none"><path d="' + d + '" fill="none" stroke="#5FD3C6" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>' +
		'<div class="dcs-range"><span>' + esc(dcsShort.format(new Date(t0 * 1000))) + '</span><span>' + span + '</span><span>' + esc(when(t1)) + '</span></div>';
}

function dcsHead(sub, active)
{
	return '<header class="al-head"><div><h1 class="display">DCS platforms</h1><p class="al-sub">' + sub + '</p></div>' +
		'<div class="al-seg"><a href="#/dcs"' + (active == 'watch' ? ' class="on"' : '') + '>Watching</a><a href="#/dcs/choose"' + (active == 'choose' ? ' class="on"' : '') + '>Choose platforms</a></div></header>';
}

// Leaflet (bundled in vendor/leaflet) with OpenStreetMap tiles; loaded on first use.
// If it can't load (or the browser is offline) the pages fall back to the dot plot.
var dcsLeafletWait = null;
function dcsLeaflet()
{
	if (window.L) return Promise.resolve(window.L);
	if (dcsLeafletWait) return dcsLeafletWait;
	dcsLeafletWait = new Promise(function (ok, fail)
	{
		var css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'vendor/leaflet/leaflet.css'; document.head.appendChild(css);
		var js = document.createElement('script'); js.src = 'vendor/leaflet/leaflet.js';
		js.onload = function () { ok(window.L); }; js.onerror = function () { dcsLeafletWait = null; fail(); };
		document.head.appendChild(js);
	});
	return dcsLeafletWait;
}
function dcsMapMake(L, el)
{
	var m = L.map(el, { scrollWheelZoom: false, worldCopyJump: true, zoomControl: true });
	L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18,
		// OpenStreetMap refuses tiles without a Referer; some sites send "Referrer-Policy: same-origin"
		// (Cloudflare, security headers), so ask for one on the tiles themselves
		referrerPolicy: 'strict-origin-when-cross-origin',
		attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(m);
	pageCleanup.push(function () { try { m.remove(); } catch (e) {} });
	return m;
}
function dcsDot(L, p, heard)
{
	return L.circleMarker([p.lat, p.lon], { radius: 6, weight: 2, color: '#0A0E22', fillColor: heard ? '#5FD3C6' : '#8C92AB', fillOpacity: .95 })
		.bindPopup('<b>' + esc(dcsName(p)) + '</b><br>' + esc((p.id || p.addr) + (p.state ? ' · ' + p.state : '')) +
			(p.pe && p.pe.length ? '<br><small>' + esc(p.pe.slice(0, 8).join(' ')) + '</small>' : '') +
			'<br><a href="#/dcs/' + p.addr + '">Details</a>');
}

function renderDcs(which)
{
	main.innerHTML = '<p class="empty">Loading DCS…</p>';
	getJSON(DCS_API + '?a=status').then(function (st)
	{
		if (!st.enabled) { main.innerHTML = '<p class="empty">' + esc(st.error || 'DCS is not set up for this station.') + '</p>'; return; }
		if (which == 'choose') dcsChoose(st);
		else if (/^[0-9A-Fa-f]{8}$/.test(which || '')) dcsPlatform(st, which.toUpperCase());
		else dcsWatching(st);
	}).catch(function () { main.innerHTML = '<p class="empty">The DCS data is not answering.</p>'; });
}

function dcsStatusTiles(st)
{
	var s = st.status || {};
	function tile(k, v, small) { return '<div class="al-tile"><div class="k">' + k + '</div><div class="v">' + v + (small ? ' <small>' + small + '</small>' : '') + '</div></div>'; }
	return '<div class="dcs-tiles">' +
		tile('Watching', st.watching, 'platforms') +
		tile('Heard', st.heard ? st.heard.count.toLocaleString() : '–', 'in 48 h') +
		tile('Reports decoded', s.messages != null ? s.messages.toLocaleString() : '–', s.started ? 'since ' + when(dcsTime(s.started)) : '') +
		tile('CRC errors', s.crc_errors != null ? s.crc_errors : '–', s.updated ? 'updated ' + ago(dcsTime(s.updated)) : '') + '</div>';
}

function dcsWatching(st)
{
	main.innerHTML = '<div class="dcs">' + dcsHead('Reports from river gauges, rain gauges and weather stations, relayed through GOES', 'watch') +
		dcsStatusTiles(st) + '<div id="dcsWMap" class="dcs-lmap" style="display:none"></div><div id="dcsList" class="dcs-grid"><p class="empty">Loading…</p></div>' +
		'<p class="caption">Values are shown as each platform sends them; units depend on the platform’s owner. Platform details: NOAA/NWS HADS.</p></div>';
	getJSON(DCS_API + '?a=watching').then(function (w)
	{
		var box = document.getElementById('dcsList');
		if (!box) return;
		if (!w.platforms.length) { box.innerHTML = '<p class="empty">No platforms chosen yet. <a href="#/dcs/choose">Choose platforms</a> by area and by what they measure.</p>'; return; }
		w.platforms.sort(function (a, b) { return (b.latest ? dcsTime(b.latest.time) : 0) - (a.latest ? dcsTime(a.latest.time) : 0); });
		var located = w.platforms.filter(function (p) { return p.lat != null; });
		if (located.length) dcsLeaflet().then(function (L)
		{
			var el = document.getElementById('dcsWMap'); if (!el) return;
			el.style.display = '';
			var m = dcsMapMake(L, el), g = L.featureGroup(located.map(function (p) { return dcsDot(L, p, !!p.latest); })).addTo(m);
			m.fitBounds(g.getBounds().pad(0.15), { maxZoom: 10 });
		}).catch(function () {});
		box.innerHTML = w.platforms.map(function (p)
		{
			var r = p.latest, vals = r ? dcsValues(r, p) : null;
			var body = !r ? '<div class="dcs-none">No report saved yet</div>' :
				vals ? '<div class="dcs-vals">' + vals.slice(0, 4).map(function (s) { return '<div><span>' + esc(s.label) + '</span><b>' + dcsFmt(s.points[0].v) + '</b></div>'; }).join('') + '</div>' :
				'<div class="dcs-none">' + (dcsIsPseudo(r) ? 'Coded data (pseudo-binary)' : 'Format not decoded yet') + ' · see details</div>';
			return '<a class="al-card dcs-card" href="#/dcs/' + p.addr + '"><h3><span>' + esc(dcsName(p)) + '</span><span>' + esc(p.state) + '</span></h3>' +
				'<div class="dcs-meta">' + esc(p.id || p.addr) + (r ? ' · ' + ago(dcsTime(r.time)) : '') + '</div>' + body + '</a>';
		}).join('');
	}).catch(function () { var b = document.getElementById('dcsList'); if (b) b.innerHTML = '<p class="empty">Could not load the platforms.</p>'; });
	timers.push(setInterval(function () { if (location.hash.replace(/^#\/?/, '') == 'dcs') { pageCleanup.forEach(function (f) { try { f(); } catch (e) {} }); pageCleanup = []; timers.forEach(clearInterval); timers = []; dcsWatching(st); } }, 2 * 60 * 1000));
}

var DCS_RANGES = [3, 7, 30];
function dcsDays() { var d = 3; try { d = +localStorage.getItem('dcsDays') || 3; } catch (e) {} return DCS_RANGES.indexOf(d) >= 0 ? d : 3; }
function dcsSgCard(reports, days)
{
	var from = Date.now() / 1000 - days * 86400, tags = dcsSgTags(reports).filter(function (x) { return x.t >= from; });
	return '<p class="caption" style="margin:12px 0 0">SensorGnome wildlife-tag receiver sending its log over GOES (NOAA/CO-OPS design). Battery is the voltage at the end of each hourly message; it climbs in daylight from solar charging. Clock state is the receiver’s own clock status every 10 minutes (2 = normal; 1 and -1 show the clock being reset or corrected).</p>' +
		'<h4 class="dcs-sg-h">Tag detections' + (tags.length ? ' (' + tags.length + ')' : '') + '</h4>' +
		(tags.length ? '<table class="dcs-sg"><tr><th>Time</th><th>Tag ID</th><th>Signal</th><th>Port</th></tr>' + tags.slice(0, 50).map(function (x)
		{ return '<tr><td>' + esc(when(Math.round(x.t))) + '</td><td><code>' + esc(x.id) + '</code></td><td>' + x.rssi + ' dBm</td><td>' + esc(x.port) + '</td></tr>'; }).join('') + '</table>' +
		'<p class="caption" style="margin:6px 0 0">CTT tag IDs. A weak hit with an ID full of F’s is often radio noise rather than a real tag.</p>'
		: '<p class="caption" style="margin:6px 0 0">No tags heard in this period.</p>');
}

function dcsPlatform(st, addr)
{
	var days = dcsDays();
	if (!document.getElementById('dcsPMap') && !document.querySelector('.dcs-raw')) main.innerHTML = '<p class="empty">Loading…</p>';
	getJSON(DCS_API + '?a=platform&addr=' + addr + '&days=' + days).then(function (p)
	{
		var series = {};
		var labels = {};
		var anyCoded = false;
		var isUscrn = false, isSg = false;
		p.reports.forEach(function (r) { (dcsValues(r, p) || []).forEach(function (s) { if (s.coded) anyCoded = true; if (s.uscrn) isUscrn = true; if (s.sg) isSg = true; labels[s.code] = s.label; (series[s.code] = series[s.code] || []).push.apply(series[s.code], s.points); }); });
		var names = Object.keys(series), last = p.reports[0];
		var info = [['NESDIS address', p.addr], ['NWS id', p.id], ['Owner', p.owner], ['Location', p.lat != null ? p.lat.toFixed(3) + ', ' + p.lon.toFixed(3) : ''],
			['Sensors', (p.pe || []).join(' ')], ['Channel', last ? last.ch + ' · ' + last.sc + ' · ' + last.baud + ' bd' : (p.heard ? p.heard.ch : '')],
			['Signal', last ? last.sig + ' dBm' : ''], ['Heard (48 h)', p.heard ? p.heard.n + (p.heard.n == 1 ? ' time' : ' times') : 'not heard']];
		main.innerHTML = '<div class="dcs">' + dcsHead(esc(dcsName(p)) + (p.state ? ', ' + esc(p.state) : ''), '') +
			'<div class="al-grid"><section class="al-card"><h3><span>Platform</span><span>' + (p.watching ? 'Watching' : 'Not watched') + '</span></h3><dl class="dcs-info">' +
			info.filter(function (x) { return x[1]; }).map(function (x) { return '<dt>' + x[0] + '</dt><dd>' + esc(x[1]) + '</dd>'; }).join('') + '</dl>' +
			(p.lat != null ? '<div id="dcsPMap" class="dcs-lmap small"></div>' : '') + '</section>' +
			'<section class="al-card"><h3><span>Last ' + days + ' days</span><span>' + p.reports.length + (p.reports.length == 1 ? ' report' : ' reports') + '</span></h3>' +
			'<div class="al-seg dcs-range-seg">' + DCS_RANGES.map(function (d) { return '<a data-d="' + d + '"' + (d == days ? ' class="on"' : '') + '>' + d + ' days</a>'; }).join('') + '</div>' +
			(p.since && dcsTime(p.since + 'T00:00:00Z') > Date.now() / 1000 - days * 86400 ? '<p class="caption" style="margin:0 0 10px">Saved since ' + esc(dcsShort.format(new Date(p.since + 'T12:00:00Z'))) + '; the chart fills in as reports arrive.</p>' : '') +
			(names.length ? '<div class="dcs-series">' + names.map(function (n)
			{
				var pts = series[n].slice().sort(function (a, b) { return b.t - a.t; });
				return '<div class="dcs-s"><div class="dcs-s-h"><span>' + esc(labels[n]) + (labels[n] != n ? ' <small>' + esc(n) + '</small>' : '') + '</span><b>' + dcsFmt(pts[0].v) + '</b></div>' + dcsSpark(pts, Date.now() / 1000 - days * 86400) + '</div>';
			}).join('') + '</div>' + (isUscrn ? '<p class="caption" style="margin:12px 0 0">USCRN climate station. Air temperature is the average of its three thermometers, leaving out one that disagrees with the other two (NCEI’s method). Humidity, surface temperature, wind, solar and wetness were matched against NCEI’s own published 5-minute values. Rain isn’t shown: NCEI works it out from the gauge’s weighing wires with its own filtering.</p>' : '') + (isSg ? dcsSgCard(p.reports, days) : '') + (anyCoded && !isUscrn ? '<p class="caption" style="margin:12px 0 0">Readings matched to the NWS sensor list for this platform. Coded and fixed-point values assume two decimal places, as the NWS does; a few platforms use another scale.</p>' : '') : '<div class="dcs-none">' + (p.reports.length ? 'This platform’s reports are in a format that is not decoded yet; the raw reports are below.' : 'No reports saved yet.') + '</div>') +
			'</section></div>' +
			'<section class="al-card" style="margin-top:20px"><h3><span>Reports</span><span>newest first</span></h3><div class="dcs-raw">' +
			p.reports.slice(0, 60).map(function (r) { return '<div><time>' + esc(when(dcsTime(r.time))) + '</time><code>' + esc(r.missed ? '(missed: no report in its time window)' : r.text) + '</code></div>'; }).join('') +
			'</div></section></div>';
		document.querySelectorAll('.dcs-range-seg a').forEach(function (b) { b.onclick = function (e)
		{
			e.preventDefault();
			try { localStorage.setItem('dcsDays', b.dataset.d); } catch (x) {}
			pageCleanup.forEach(function (f) { try { f(); } catch (x) {} }); pageCleanup = []; timers.forEach(clearInterval); timers = [];
			dcsPlatform(st, addr);
		}; });
		if (p.lat != null) dcsLeaflet().then(function (L)
		{
			var el = document.getElementById('dcsPMap'); if (!el) return;
			var m = dcsMapMake(L, el); m.setView([p.lat, p.lon], 10);
			dcsDot(L, p, !!p.heard).addTo(m);
		}).catch(function () { var el = document.getElementById('dcsPMap'); if (el) el.remove(); });
	}).catch(function () { main.innerHTML = '<p class="empty">Could not load this platform.</p>'; });
	// keep up with new reports (same 2 minutes as the Watching page)
	timers.push(setInterval(function ()
	{
		if (location.hash.replace(/^#\/?/, '').toUpperCase() != ('DCS/' + addr)) return;
		var y = window.scrollY;
		pageCleanup.forEach(function (f) { try { f(); } catch (e) {} }); pageCleanup = []; timers.forEach(clearInterval); timers = [];
		dcsPlatform(st, addr); setTimeout(function () { window.scrollTo(0, y); }, 600);
	}, 2 * 60 * 1000));
}

function dcsChoose(st)
{
	var s = st.settings || { area: 'radius', lat: st.center ? st.center[0] : null, lon: st.center ? st.center[1] : null, radius_km: 150, states: [], measure: ['river', 'rain'], add: [], remove: [] };
	var miles = function (km) { return Math.round(km / 1.609344); };
	main.innerHTML = '<div class="dcs">' + dcsHead('Pick the platforms this station saves: where they are, and what they measure', 'choose') +
		(st.platforms ? '' : '<p class="dcs-warn">The NWS platform list has not been downloaded yet. It downloads once a week (needs internet).</p>') +
		(st.editable ? '' : '<p class="dcs-warn">This page is read-only here. Changes can only be made from a browser on the station’s own network.</p>') +
		'<div class="al-grid"><section class="al-card"><h3><span>1 · Where</span></h3>' +
		'<div class="al-seg dcs-mode"><a data-m="radius">Around a point</a><a data-m="states">By state</a></div>' +
		'<div id="dcsRadius" class="dcs-form"><label>Latitude<input id="dcsLat" inputmode="decimal" value="' + (s.lat != null ? s.lat : '') + '"></label>' +
		'<label>Longitude<input id="dcsLon" inputmode="decimal" value="' + (s.lon != null ? s.lon : '') + '"></label>' +
		'<label class="wide">Distance <span id="dcsRadTxt"></span><input id="dcsRad" type="range" min="10" max="1000" step="10" value="' + Math.min(1000, s.radius_km) + '"></label>' +
		'<button class="al-btn" id="dcsHere">&#8982; Use my location</button></div>' +
		'<div id="dcsStates" class="dcs-form"><label class="wide">States (two-letter codes)<input id="dcsSt" placeholder="WI, MN, IL" value="' + esc(s.states.join(', ')) + '"></label></div>' +
		'<h3 style="margin-top:22px"><span>2 · What they measure</span></h3><div class="dcs-chips">' +
		'<label><input type="checkbox" value="all"' + (s.measure.indexOf('all') >= 0 ? ' checked' : '') + '><span>Everything</span></label>' +
		st.measure.map(function (m) { return '<label title="' + esc(m.codes.join(' ')) + '"><input type="checkbox" value="' + m.id + '"' + (s.measure.indexOf(m.id) >= 0 ? ' checked' : '') + '><span>' + esc(m.label) + '</span></label>'; }).join('') +
		'</div><h3 style="margin-top:22px"><span>3 · Add by address</span><span>optional</span></h3>' +
		'<p class="dcs-hint" style="display:block">Any GOES platform address (8 characters, 0-9 and A-F), even one that is outside the area or not in the NWS list. Separate several with spaces or commas.</p>' +
		'<div class="dcs-form dcs-add"><label><input id="dcsAddIn" placeholder="e.g. FED0F920, 17C15508" autocomplete="off" spellcheck="false"></label><button class="al-btn" id="dcsAddBtn">Add</button></div>' +
		'<p class="dcs-msg" id="dcsAddMsg"></p><div class="dcs-added" id="dcsAdded"></div>' +
		'<div class="al-btns" style="justify-content:flex-start"><button class="al-btn acc" id="dcsSave"' + (st.editable ? '' : ' disabled') + '>Save choice</button><span id="dcsMsg" class="dcs-msg"></span></div></section>' +
		'<section class="al-card"><h3><span>Selected</span><span id="dcsCount">–</span></h3><div id="dcsLMap" class="dcs-lmap"></div><svg id="dcsMap" class="dcs-map" viewBox="0 0 400 300" style="display:none"></svg><p class="dcs-hint" id="dcsHint"></p><div id="dcsPrev" class="dcs-prev"></div></section></div>' +
		'<p class="caption">Each platform reports every 15 minutes to a few hours. ' + (st.platforms ? st.platforms.count.toLocaleString() + ' platforms in the NWS list (' + esc(st.platforms.updated.substr(0, 10)) + ').' : '') +
		' Up to 5,000 can be saved; a few hundred keeps the pages quick.</p></div>';

	var $ = function (id) { return document.getElementById(id); };
	function setMode(m) { s.area = m; document.querySelectorAll('.dcs-mode a').forEach(function (a) { a.classList.toggle('on', a.dataset.m == m); }); $('dcsRadius').style.display = m == 'radius' ? '' : 'none'; $('dcsStates').style.display = m == 'states' ? '' : 'none'; preview(); }
	function read()
	{
		s.lat = parseFloat($('dcsLat').value); s.lon = parseFloat($('dcsLon').value);
		if (isNaN(s.lat)) s.lat = null; if (isNaN(s.lon)) s.lon = null;
		s.radius_km = +$('dcsRad').value;
		s.states = $('dcsSt').value.split(/[\s,;]+/).filter(function (x) { return /^[A-Za-z]{2}$/.test(x); }).map(function (x) { return x.toUpperCase(); });
		s.measure = [].map.call(document.querySelectorAll('.dcs-chips input:checked'), function (i) { return i.value; });
		$('dcsRadTxt').textContent = s.radius_km + ' km (' + miles(s.radius_km) + ' mi)';
	}
	var lmap = null, lLayer = null, lFit = '';
	dcsLeaflet().then(function (L)
	{
		var el = $('dcsLMap'); if (!el) return;
		lmap = dcsMapMake(L, el); lmap.setView([s.lat != null ? s.lat : 39, s.lon != null ? s.lon : -96], s.lat != null ? 7 : 4);
		lmap.on('click', function (e)
		{
			if (s.area != 'radius') return;
			$('dcsLat').value = e.latlng.lat.toFixed(3); $('dcsLon').value = L.Util.wrapNum(e.latlng.lng, [-180, 180]).toFixed(3); preview();
		});
		$('dcsHint').textContent = 'Tap the map to move the centre.';
		if (lastList) draw(lastList);
	}).catch(function () { $('dcsLMap').style.display = 'none'; $('dcsMap').style.display = ''; if (lastList) draw(lastList); });
	var lastList = null;
	function draw(list)
	{
		lastList = list;
		var pts = list.filter(function (p) { return p.lat != null; });
		$('dcsHint').style.display = s.area == 'radius' && lmap ? '' : 'none';
		if (lmap)
		{
			var L = window.L;
			if (lLayer) lmap.removeLayer(lLayer);
			lLayer = L.featureGroup().addTo(lmap);
			if (s.area == 'radius' && s.lat != null && s.lon != null)
			{
				L.circle([s.lat, s.lon], { radius: s.radius_km * 1000, color: '#86A8FF', weight: 2, dashArray: '6 6', fillColor: '#86A8FF', fillOpacity: .06, interactive: false }).addTo(lLayer);
				L.circleMarker([s.lat, s.lon], { radius: 6, color: '#0A0E22', weight: 2, fillColor: '#F0B35A', fillOpacity: 1, interactive: false }).addTo(lLayer);
			}
			pts.slice(0, 1500).forEach(function (p) { dcsDot(L, p, !!p.heard).addTo(lLayer); });
			// refit only when the area changes, not on every measurement toggle
			var key = s.area + '|' + (s.area == 'radius' ? [s.lat, s.lon, s.radius_km].join() : s.states.join());
			if (key != lFit && lLayer.getLayers().length) { lFit = key; lmap.fitBounds(lLayer.getBounds().pad(0.08), { maxZoom: 10 }); }
			return;
		}
		if (!pts.length) { $('dcsMap').innerHTML = ''; return; }
		var la0 = Infinity, la1 = -Infinity, lo0 = Infinity, lo1 = -Infinity;
		pts.forEach(function (p) { la0 = Math.min(la0, p.lat); la1 = Math.max(la1, p.lat); lo0 = Math.min(lo0, p.lon); lo1 = Math.max(lo1, p.lon); });
		if (s.area == 'radius' && s.lat != null) { var dl = s.radius_km / 111, dn = dl / Math.cos(s.lat * Math.PI / 180); la0 = s.lat - dl; la1 = s.lat + dl; lo0 = s.lon - dn; lo1 = s.lon + dn; }
		var k = Math.cos((la0 + la1) / 2 * Math.PI / 180), w = (lo1 - lo0) * k || 1, h = (la1 - la0) || 1, sc = Math.min(380 / w, 280 / h);
		function x(lon) { return 200 + (lon - (lo0 + lo1) / 2) * k * sc; } function y(lat) { return 150 - (lat - (la0 + la1) / 2) * sc; }
		var g = '';
		if (s.area == 'radius' && s.lat != null) g += '<ellipse cx="' + x(s.lon) + '" cy="' + y(s.lat) + '" rx="' + (s.radius_km / 111 * sc) + '" ry="' + (s.radius_km / 111 * sc) + '" fill="rgba(134,168,255,.06)" stroke="rgba(134,168,255,.35)" stroke-dasharray="4 4"/><circle cx="' + x(s.lon) + '" cy="' + y(s.lat) + '" r="4" fill="#F0B35A"/>';
		g += pts.map(function (p) { return '<circle cx="' + x(p.lon).toFixed(1) + '" cy="' + y(p.lat).toFixed(1) + '" r="3" fill="' + (p.heard ? '#5FD3C6' : '#8C92AB') + '"><title>' + esc(dcsName(p)) + '</title></circle>'; }).join('');
		$('dcsMap').innerHTML = g;
	}
	var pend = 0;
	function preview()
	{
		read();
		var me = ++pend;
		getJSON(DCS_API + '?a=preview&s=' + enc(JSON.stringify(s))).then(function (r)
		{
			if (me != pend) return;
			var heard = r.platforms.filter(function (p) { return p.heard; }).length;
			$('dcsCount').textContent = r.count.toLocaleString() + ' platforms · ' + heard + ' heard here';
			draw(r.platforms);
			$('dcsPrev').innerHTML = r.platforms.slice(0, 200).map(function (p) { return '<div><i class="' + (p.heard ? 'on' : '') + '"></i><span>' + esc(dcsName(p)) + '</span><small>' + esc(p.state + ' · ' + p.pe.slice(0, 6).join(' ')) + '</small></div>'; }).join('') +
				(r.count > 200 ? '<div class="dcs-more">and ' + (r.count - 200).toLocaleString() + ' more</div>' : '');
		}).catch(function () { if (me == pend) $('dcsCount').textContent = 'Platform list not available'; });
	}
	s.add = s.add || []; s.remove = s.remove || []; s.custom = s.custom && !Array.isArray(s.custom) ? s.custom : {};
	// one row per added address: optional name and location (shown on the cards and map)
	function showAdded()
	{
		var box = $('dcsAdded');
		if (!s.add.length) { box.innerHTML = ''; return; }
		box.innerHTML = '<div class="dcs-addrow head"><span>Address</span><span>Name (optional)</span><span>Latitude</span><span>Longitude</span><span></span></div>' +
			s.add.map(function (a)
			{
				var c = s.custom[a] || {};
				return '<div class="dcs-addrow" data-a="' + esc(a) + '"><code>' + esc(a) + '</code>' +
					'<input data-f="name" maxlength="60" placeholder="name (optional)" value="' + esc(c.name || '') + '">' +
					'<input data-f="lat" inputmode="decimal" placeholder="latitude" value="' + (c.lat != null ? c.lat : '') + '">' +
					'<input data-f="lon" inputmode="decimal" placeholder="longitude" value="' + (c.lon != null ? c.lon : '') + '">' +
					'<button type="button" class="dcs-x" aria-label="Remove ' + esc(a) + '">&times;</button></div>';
			}).join('');
		box.querySelectorAll('.dcs-addrow[data-a]').forEach(function (row)
		{
			var a = row.dataset.a;
			row.querySelectorAll('input').forEach(function (i) { i.addEventListener('change', function ()
			{
				var c = s.custom[a] = s.custom[a] || {}, v = i.value.trim();
				if (i.dataset.f == 'name') c.name = v;
				else c[i.dataset.f] = v === '' || isNaN(parseFloat(v)) ? null : parseFloat(v);
				if (!c.name && c.lat == null && c.lon == null) delete s.custom[a];
				preview();
			}); });
			row.querySelector('.dcs-x').onclick = function () { s.add = s.add.filter(function (x) { return x != a; }); delete s.custom[a]; showAdded(); preview(); };
		});
	}
	function addAddresses()
	{
		var words = $('dcsAddIn').value.toUpperCase().split(/[\s,;]+/).filter(Boolean), bad = [], fresh = [];
		words.forEach(function (w) { if (!/^[0-9A-F]{8}$/.test(w)) bad.push(w); else if (s.add.indexOf(w) < 0) { s.add.push(w); fresh.push(w); } s.remove = s.remove.filter(function (x) { return x != w; }); });
		$('dcsAddIn').value = bad.join(' ');
		$('dcsAddMsg').textContent = bad.length ? 'Not a platform address (needs 8 characters, 0-9 and A-F): ' + bad.join(', ') : (fresh.length ? 'Added ' + fresh.join(', ') + '. Press Save choice to keep it.' : '');
		showAdded(); preview();
	}
	$('dcsAddBtn').onclick = function (e) { e.preventDefault(); addAddresses(); };
	$('dcsAddIn').addEventListener('keydown', function (e) { if (e.key == 'Enter') { e.preventDefault(); addAddresses(); } });
	showAdded();
	document.querySelectorAll('.dcs-mode a').forEach(function (a) { a.onclick = function (e) { e.preventDefault(); setMode(a.dataset.m); }; });
	['dcsLat', 'dcsLon', 'dcsSt'].forEach(function (id) { $(id).addEventListener('change', preview); });
	$('dcsRad').addEventListener('input', function () { read(); });
	$('dcsRad').addEventListener('change', preview);
	document.querySelectorAll('.dcs-chips input').forEach(function (i) { i.addEventListener('change', preview); });
	$('dcsHere').onclick = function ()
	{
		var b = this;
		if (!navigator.geolocation) { b.textContent = 'Not available'; return; }
		navigator.geolocation.getCurrentPosition(function (p) { $('dcsLat').value = p.coords.latitude.toFixed(3); $('dcsLon').value = p.coords.longitude.toFixed(3); preview(); },
			function () { b.textContent = 'Location not allowed'; b.title = 'Browsers only share location on a secure (https) address'; });
	};
	$('dcsSave').onclick = function ()
	{
		read();
		$('dcsMsg').textContent = 'Saving…';
		fetch(DCS_API + '?a=save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) })
			.then(function (r) { return r.json(); })
			.then(function (r)
			{
				if (r.error) { $('dcsMsg').textContent = r.error; return; }
				// read the saved choice back, so a save that didn't stick is noticed
				return getJSON(DCS_API + '?a=status').then(function (st2)
				{
					var got = (st2.settings && st2.settings.add) || [], missing = s.add.filter(function (a) { return got.indexOf(a) < 0; });
					$('dcsMsg').textContent = missing.length ? 'The save did not stick (' + missing.join(', ') + ' missing). Check that the DCS folder can be written, then try again.'
						: 'Saved: goesproc now keeps ' + r.count.toLocaleString() + ' platforms (' + st2.watching + ' in its list). Reports appear as they come in.';
				});
			})
			.catch(function () { $('dcsMsg').textContent = 'Could not save.'; });
	};
	setMode(s.area);
}

function route()
{
	timers.forEach(clearInterval); timers = [];
	pageCleanup.forEach(function (f) { try { f(); } catch (e) {} }); pageCleanup = [];
	var parts = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
	var page = parts[0] || 'overview';
	document.querySelectorAll('.nav a').forEach(function (a) { a.toggleAttribute('aria-current', a.dataset.route == page); if (a.dataset.route == page) a.setAttribute('aria-current', 'page'); });
	window.scrollTo(0, 0);
	if (page == 'imagery') renderImagery(parts[1], parts[2]);
	else if (page == 'emwin') renderEmwin(parts[1]);
	else if (page == 'weather') renderWeather();
	else if (page == 'space') renderSpace();
	else if (page == 'receivers') renderReceivers();
	else if (page == 'geomosaic') renderGeoMosaic(parts[1], parts[2]);
	else if (page == 'align') renderAlign(parts[1]);
	else if (page == 'dcs') renderDcs(parts[1]);
	else if (page == 'settings') renderSettings();
	else if (page == 'credits') renderCredits();
	else renderOverview();
	document.title = (page == 'overview' ? '' : (page == 'emwin' ? 'EMWIN' : page == 'settings' ? 'Local settings' : page == 'align' ? 'Dish alignment' : page == 'dcs' ? 'DCS platforms' : page == 'geomosaic' ? 'GeoMosaic' : page.charAt(0).toUpperCase() + page.slice(1)) + ', ') + 'USradioguy ground station';
}

getJSON(API.preload).then(function (c) { config = c;
	var gm = document.querySelector('.nav a[data-route="geomosaic"]'); if (gm) gm.hidden = !Object.keys(geoMosaics()).length;
	route(); window.addEventListener('hashchange', route); })
	.catch(function () { main.innerHTML = '<p class="empty">The station’s data feed is not answering. Check that Apache is running, then reload.</p>'; });
})();
