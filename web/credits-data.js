// Credits shown on the classic site and the Earth Lab (USRadioguy, November 2026).
// Contributors and beta testers are listed in credits.ini (see credits.php).
window.CREDITS = [
	{ title: "USRadioguy Ground Station", items: [
		{ name: "Carl Reinemann, USRadioguy", link: "https://usradioguy.com", text: "Station operator, Horicon, Wisconsin. USRadioguy edition of goestools, USRG GeoColor and GeoFusion, Himawari-9 additions, color tables, the Ground Station package and installers, Earth Lab, the Ground Station HUD and the themes." },
		{ name: "USRadioguy.com", link: "https://usradioguy.com", text: "Guides, the installer page, station news and satellite imagery." },
		{ name: "Support the project on Ko-fi", link: "https://ko-fi.com/usradioguy", text: "ko-fi.com/usradioguy. Keeping the software, servers and station running costs money. Every coffee helps." },
		{ name: "USRadioguy on Facebook", link: "https://www.facebook.com/usradioguy/", text: "Station news and new releases." },
		{ name: "Geostationary Satellite group", link: "https://www.facebook.com/groups/gswsg", text: "The Facebook group for GOES and Himawari ground station operators." }
	] },
	{ title: "Hardware", items: [
		{ name: "Nooelec", link: "https://www.nooelec.com", text: "SDR receivers, LNAs and filters used at the station." },
		{ name: "Tried and tested hardware", link: "https://usradioguy.com/tried-and-tested-hardware/", text: "The dishes, feeds, LNAs, SDRs and computers USRadioguy has used and recommends." }
	] },
	{ title: "Built on open source", items: [
		{ name: "goestools", by: "Pieter Noordhuis and contributors", link: "https://github.com/pietern/goestools", text: "The receiver and decoder at the heart of every station. BSD 2-Clause license." },
		{ name: "Vitality GOES", by: "Jamie Vital", link: "https://github.com/JVital2013/vitality-goes", text: "The web app this site is built on. GNU General Public License v3." }
	] },
	{ title: "Satellites and weather data", items: [
		{ name: "NOAA / NESDIS", link: "https://www.nesdis.noaa.gov", text: "GOES-19 (East) and GOES-18 (West) HRIT broadcast: imagery, EMWIN and space weather messages." },
		{ name: "Japan Meteorological Agency", link: "https://www.jma.go.jp/jma/indexe.html", text: "Himawari-9 imagery, relayed by NOAA over GOES-18." },
		{ name: "National Weather Service", link: "https://www.weather.gov/emwin/", text: "EMWIN bulletins, charts and radar, and the EMWIN Text Product Catalog." },
		{ name: "NASA FIRMS", by: "LANCE, NASA Earth Science Data and Information System", link: "https://firms.modaps.eosdis.nasa.gov", text: "Active fire detections from VIIRS on NOAA-20 and NOAA-21, used for USRG Active Fires." },
		{ name: "NOAA GOES DCS and NWS HADS", by: "NOAA NESDIS and the National Weather Service", link: "https://hads.ncep.noaa.gov", text: "Platform reports relayed by the GOES Data Collection System, and the HADS list of platform locations and sensors used on the DCS page." },
		{ name: "OpenStreetMap and Leaflet", by: "OpenStreetMap contributors; Volodymyr Agafonkin and Leaflet contributors", link: "https://www.openstreetmap.org/copyright", text: "Map tiles (ODbL) and the map library (BSD-2) used on the DCS pages." },
		{ name: "NOAA / NASA JPSS", link: "https://www.nesdis.noaa.gov/our-satellites/currently-flying/joint-polar-satellite-system", text: "VIIRS true color imagery." }
	] },
	{ title: "Earth imagery and maps", items: [
		{ name: "NASA Blue Marble", by: "NASA Earth Observatory, Reto Stöckli", link: "https://visibleearth.nasa.gov/collection/1484/blue-marble", text: "Monthly land colors used by USRG GeoColor and GeoFusion." },
		{ name: "NASA Black Marble 2016", by: "NASA Earth Observatory images by Joshua Stevens, using Suomi NPP VIIRS data from Miguel Román, NASA GSFC", link: "https://science.nasa.gov/earth/earth-observatory/earth-at-night/maps", text: "City lights on the night side of the GeoColor composite maps." },
		{ name: "Natural Earth", link: "https://www.naturalearthdata.com", text: "Coastlines, borders and state lines on the map overlays (public domain)." }
	] },
	{ title: "Space weather", items: [
		{ name: "NASA Solar Dynamics Observatory", by: "NASA/SDO and the AIA science team", link: "https://sdo.gsfc.nasa.gov", text: "SDO 193 Å and 171 Å images and movies, and the 211-193-171 Å three-wavelength movie." },
		{ name: "NOAA GOES-18 SUVI", by: "via the UW-Madison Space Science and Engineering Center (SSEC)", link: "https://www.ssec.wisc.edu", text: "Solar Ultraviolet Imager pictures and color composites." },
		{ name: "NOAA Space Weather Prediction Center", link: "https://www.swpc.noaa.gov", text: "Aurora forecast (OVATION), WSA-ENLIL solar wind and geospace models, the solar activity summary (forecast discussion), alerts and watches." },
		{ name: "NOAA solar wind and aurora movies", by: "NOAA, served by Universe Monitor (universemonitor.com)", link: "https://sos.noaa.gov/copyright/#use-of-digital-media-created-by-noaa-general-digital-media-conditions", text: "The 7-day WSA-ENLIL solar wind and 1-day aurora forecast movies, created by NOAA and used under NOAA's general digital media conditions." }
	] },
	{ title: "Software, icons and fonts", items: [
		{ name: "Font Awesome Free 5", link: "https://fontawesome.com", text: "Icons (CC BY 4.0) and icon font (SIL OFL 1.1)." },
		{ name: "lightGallery", by: "Sachin Neravath", link: "https://www.lightgalleryjs.com", text: "Image viewer. GNU GPL v3." },
		{ name: "Open Sans, Inter and Newsreader", link: "https://openfontlicense.org", text: "Fonts, under the SIL Open Font License." },
		{ name: "And the tools underneath", text: "FFmpeg, OpenCV, PROJ, Apache, PHP, Python and Raspberry Pi OS." }
	] }
];
