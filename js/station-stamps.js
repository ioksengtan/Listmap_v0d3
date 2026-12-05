(function () {
  'use strict';

  const DATA_URL = 'data/station-stamps.json';
  const byId = (id) => document.getElementById('stamps-' + id);

  function buildCollection(stations) {
    const map = window.ListmapMapCore.createMap('stamps-map', { center: [35, 138], zoom: 6 });
    const syncMapSize = () => { map.invalidateSize(); };
    window.addEventListener('resize', syncMapSize);
    const book = byId('book');
    const picture = byId('image');
    const counter = byId('counter');
    const prev = byId('prev');
    const next = byId('next');
    const dialog = byId('dialog');
    const disclaimer = byId('disclaimer').textContent;
    const artworkCredit = book.querySelector('.stamps-disclaimer').textContent;
    const stampNotice = disclaimer + ' ' + artworkCredit;
    for (const note of document.querySelectorAll('.stamps-disclaimer')) {
      note.textContent = stampNotice;
    }
    const gameLink = book.querySelector('.sb-storylink');
    const coords = stations.map((station) => station.coord);
    let current = 0;

    function showLarge(station) {
      const image = dialog.querySelector('img');
      image.src = station.image.large;
      image.alt = station.alt;
      byId('dialog-title').textContent = station.name_zh + '站戳章';
      dialog.showModal();
    }

    function makePopup(station) {
      const popup = document.createElement('div');
      popup.className = 'sb-pop stamps-pop';

      const thumb = new Image(128, 128);
      thumb.src = station.image.thumb;
      thumb.alt = station.alt;
      const name = document.createElement('h3');
      name.textContent = station.name_zh + '站';
      const blurb = document.createElement('p');
      blurb.textContent = station.blurb;
      const note = document.createElement('p');
      note.className = 'sb-ai-note stamps-disclaimer';
      note.textContent = stampNotice;

      const actions = document.createElement('div');
      actions.className = 'sb-pop__actions';
      const enlarge = document.createElement('button');
      enlarge.type = 'button';
      enlarge.className = 'sb-btn sb-btn--ghost';
      enlarge.textContent = '放大戳章';
      enlarge.addEventListener('click', () => showLarge(station));
      const link = gameLink.cloneNode(true);
      link.className = 'sb-btn sb-btn--ghost';
      link.textContent = '前往遊戲';
      actions.append(enlarge, link);
      popup.append(thumb, name, blurb, note, actions);
      return popup;
    }

    function makeMarker(station, index) {
      const label = document.createElement('span');
      label.className = 'sb-label';
      label.textContent = station.name_zh;
      const dot = document.createElement('span');
      dot.className = 'sb-pin sb-pin--dot';
      const icon = document.createElement('span');
      icon.append(dot, label);
      // At the overview scale, the two Tokyo-area pins are almost coincident.
      // Place their labels on opposite sides of the true coordinate.
      const offset = { ueno: ' stamps-marker--above', tokyo: ' stamps-marker--below' };
      const marker = L.marker(station.coord, {
        title: station.name_zh + '站',
        icon: L.divIcon({
          className: 'sb-pin-wrap sb-pin-wrap--labeled stamps-marker stamps-label-' + station.slug + (offset[station.slug] || ''),
          html: icon,
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          popupAnchor: [0, -8]
        })
      }).addTo(map);
      marker.getElement().setAttribute('role', 'button');
      marker.getElement().setAttribute('aria-label', station.name_zh + '站');
      marker.bindPopup(() => makePopup(station), { autoPanPadding: [12, 12] });
      marker.on('popupopen', () => select(index));
      return marker;
    }

    function select(index) {
      current = index;
      const station = stations[index];
      picture.src = station.image.large;
      picture.alt = station.alt;
      byId('name').textContent = station.name_zh + '站';
      byId('region').textContent = station.region;
      byId('blurb').textContent = station.blurb;
      counter.textContent = (index + 1) + ' / ' + stations.length;
      prev.disabled = index === 0;
      next.disabled = index === stations.length - 1;
      markers.forEach((marker, i) => marker.getElement().setAttribute('aria-current', i === index));
    }

    function flip(index) {
      map.closePopup();
      map.stop();
      select(index);
      map.setView(coords[index], 14);
    }

    function overview() {
      map.closePopup();
      map.stop();
      window.ListmapMapCore.fitLocations(map, coords, [64, 44]);
    }

    const markers = stations.map(makeMarker);
    // Zoomed far out, nearby stations (Tokyo, Kansai, Kyushu) would hide each
    // other's labels; css spreads them only while the map is at this scale.
    const WIDE_ZOOM = 9;
    const syncLabelSpread = () => {
      const zoom = map.getZoom();
      const classes = map.getContainer().classList;
      classes.toggle('stamps-map--wide', zoom <= WIDE_ZOOM);
      classes.toggle('stamps-map--zoom-5', zoom === 5);
    };
    map.on('zoomend', syncLabelSpread);
    syncLabelSpread();
    prev.addEventListener('click', () => flip(current - 1));
    next.addEventListener('click', () => flip(current + 1));
    byId('enlarge').addEventListener('click', () => showLarge(stations[current]));
    byId('overview').addEventListener('click', overview);
    byId('overview').disabled = false;
    select(0);
    book.hidden = false;
    byId('status').hidden = true;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        syncMapSize();
        overview();
      });
    });
  }

  window.ListmapCollectionData.fetchJsonWithRetry(DATA_URL).then(({ stations }) => {
    if (!stations.length) throw new Error('No station stamps');
    buildCollection(stations);
  }).catch((error) => {
    console.error('station-stamps: failed to load', error);
    byId('status').textContent = '車站戳章載入失敗，請重新整理頁面。';
  });
})();
