'use strict';
/* Константи: видове обекти, полета по подразбиране, цветове на влакната, сплитери */

const APP_NAME = 'PON Карта';

/** Хранилище в GitHub, от което приложението проверява за нови версии */
const UPDATE_REPO = 'Bonevv/pon-karta';

/**
 * Видове обекти.
 * net: участва във връзките (кабели/влакна); splitters: може да има сплитери.
 */
const TYPES = {
  box:     { label: 'Кутия',               plural: 'Кутии',    prefix: 'К-',   color: '#1565C0', short: 'К',   net: true,  splitters: true },
  client:  { label: 'Клиент',              plural: 'Клиенти',  prefix: '',     color: '#2E7D32', short: '',    net: true,  splitters: false },
  closure: { label: 'Муфа',                plural: 'Муфи',     prefix: 'М-',   color: '#EF6C00', short: 'М',   net: true,  splitters: true },
  cabinet: { label: 'Разпределителен шкаф', plural: 'Шкафове',  prefix: 'ШК-',  color: '#00796B', short: 'ШК',  net: true,  splitters: true },
  odf:     { label: 'ODF',                 plural: 'ODF',      prefix: 'ODF-', color: '#3949AB', short: 'ODF', net: true,  splitters: true },
  olt:     { label: 'OLT',                 plural: 'OLT',      prefix: 'OLT-', color: '#6A1B9A', short: 'OLT', net: true,  splitters: false },
  pole:    { label: 'Стълб',               plural: 'Стълбове', prefix: 'С-',   color: '#616161', short: '',    net: false, splitters: false },
  manhole: { label: 'Шахта',               plural: 'Шахти',    prefix: 'Ш-',   color: '#5D4037', short: '',    net: false, splitters: false },
  slack:   { label: 'Резерв кабел',        plural: 'Резерви',  prefix: 'Р-',   color: '#8D6E63', short: '',    net: false, splitters: false },
  other:   { label: 'Друго',               plural: 'Други',    prefix: 'Д-',   color: '#546E7A', short: '',    net: false, splitters: false },
};
// на английски — латински съкращения за имената на новите обекти и значките
if (typeof I18N !== 'undefined' && I18N.isEn()) {
  const EN = { box: ['B-', 'B'], closure: ['SC-', 'SC'], cabinet: ['CAB-', 'CAB'], pole: ['P-', ''], manhole: ['MH-', ''], slack: ['SL-', ''], other: ['X-', ''] };
  for (const [k, [prefix, short]] of Object.entries(EN)) Object.assign(TYPES[k], { prefix, short });
}
const TYPE_ORDER = ['box', 'client', 'closure', 'cabinet', 'odf', 'olt', 'pole', 'manhole', 'slack', 'other'];

/** Полета по подразбиране — могат да се променят от Настройки → Полета */
const DEFAULT_FIELDS = {
  client:  ['Адрес', 'Телефон', 'ONT сериен №', 'ONT модел', 'Договор №', 'Абонамент', 'VLAN', 'Бележка'],
  box:     ['Адрес', 'Модел', 'Монтирана на', 'Бележка'],
  closure: ['Адрес', 'Модел', 'Монтирана на', 'Бележка'],
  cabinet: ['Адрес', 'Модел', 'Бележка'],
  odf:     ['Местоположение', 'Модел', 'Бележка'],
  olt:     ['Модел', 'IP адрес', 'Местоположение', 'Бележка'],
  pole:    ['Номер', 'Собственик', 'Тип', 'Бележка'],
  manhole: ['Номер', 'Собственик', 'Бележка'],
  slack:   ['Дължина на резерва (м)', 'Бележка'],
  other:   ['Описание', 'Бележка'],
  cable:   ['Тип', 'Производител', 'Монтаж', 'Бележка'],
};

/** Колко дни изтритото стои в кошчето */
const TRASH_DAYS = 30;

/** Цветов код на влакната */
const FIBER_SCHEMES = {
  tia: {
    label: 'TIA-598 (синьо, оранжево, зелено…)',
    names: ['син', 'оранжев', 'зелен', 'кафяв', 'сив', 'бял', 'червен', 'черен', 'жълт', 'виолетов', 'розов', 'тюркоазен'],
    hex:   ['#1E63D6', '#FF8C00', '#2E9E44', '#8B5A2B', '#9E9E9E', '#FFFFFF', '#E53935', '#212121', '#FDD835', '#8E24AA', '#F48FB1', '#26C6DA'],
  },
  din: {
    label: 'DIN VDE 0888 (червено, зелено, синьо…)',
    names: ['червен', 'зелен', 'син', 'жълт', 'бял', 'сив', 'кафяв', 'виолетов', 'тюркоазен', 'черен', 'оранжев', 'розов'],
    hex:   ['#E53935', '#2E9E44', '#1E63D6', '#FDD835', '#FFFFFF', '#9E9E9E', '#8B5A2B', '#8E24AA', '#26C6DA', '#212121', '#FF8C00', '#F48FB1'],
  },
};

const FIBER_COUNTS = [1, 2, 4, 6, 8, 12, 16, 24, 36, 48, 72, 96, 144, 192, 288];

/** Сплитери: съотношение, брой изходи, затихване по изход (dB) */
function asymLoss(pct) { return Math.round((-10 * Math.log10(pct / 100) + 0.4) * 10) / 10; }
const SPLIT_RATIOS = [
  { v: '2',     label: '1:2',          ports: 2,  loss: [3.7, 3.7] },
  { v: '4',     label: '1:4',          ports: 4,  loss: 7.3 },
  { v: '8',     label: '1:8',          ports: 8,  loss: 10.5 },
  { v: '16',    label: '1:16',         ports: 16, loss: 13.7 },
  { v: '32',    label: '1:32',         ports: 32, loss: 17.1 },
  { v: '64',    label: '1:64',         ports: 64, loss: 20.5 },
  { v: '5/95',  label: '1:2 (5/95)',   ports: 2,  pct: [5, 95] },
  { v: '10/90', label: '1:2 (10/90)',  ports: 2,  pct: [10, 90] },
  { v: '20/80', label: '1:2 (20/80)',  ports: 2,  pct: [20, 80] },
  { v: '30/70', label: '1:2 (30/70)',  ports: 2,  pct: [30, 70] },
  { v: '40/60', label: '1:2 (40/60)',  ports: 2,  pct: [40, 60] },
];
SPLIT_RATIOS.forEach(r => {
  if (r.pct) r.loss = r.pct.map(asymLoss);
});

/** Затихване за ориентировъчно изчисление */
const LOSS = {
  fiberPerKm: 0.35,  // dB/км
  splice: 0.1,       // dB на кабелен участък (заварка)
  connectors: 1.0,   // dB общо за конектори (OLT + ONT)
};

/** Слоеве на картата по подразбиране */
const DEFAULT_LAYERS = {
  box: true, client: true, closure: true, cabinet: true, odf: true, olt: true,
  pole: true, manhole: true, slack: true, other: true, cables: true, labels: true, cluster: true, planned: true,
};

/** Допълнителни слоеве върху картата (безплатни, без регистрация) */
const OVERLAYS = {
  cadBuildings: {
    label: 'Сгради',
    url: 'https://inspire.cadastre.bg/arcgis/services/Building/MapServer/WMSServer',
    layers: '0', minZoom: 16, opacity: 0.45,
  },
  cadParcels: {
    label: 'Имоти (с номерата)',
    url: 'https://inspire.cadastre.bg/arcgis/services/Cadastral_Parcel/MapServer/WMSServer',
    layers: '0', minZoom: 15, opacity: 0.85,
  },
};

/** Как да се показват кабелите */
const LINK_MODES = {
  faded:  { label: 'Бледи', sub: 'Кабелите са бледи, дроповете до клиентите не се виждат. Свързаното се осветява, като докоснете обект.' },
  pon:    { label: 'По PON порт', sub: 'Всеки PON порт е в различен цвят. Дроповете не се виждат.' },
  all:    { label: 'Всички', sub: 'Всички кабели, включително дроповете.' },
  hidden: { label: 'Скрити', sub: 'Не се виждат кабели, освен свързаните с избрания обект.' },
};

/** Цветове за PON портовете */
const PON_COLORS = ['#E53935', '#1E88E5', '#43A047', '#FB8C00', '#8E24AA', '#00ACC1', '#6D4C41', '#D81B60',
  '#3949AB', '#7CB342', '#F4511E', '#00897B', '#5E35B1', '#C0CA33', '#546E7A', '#FFB300'];

/** Бърз филтър „Покажи само…“ — групите могат да се комбинират */
const ONLY_GROUPS = [
  { key: 'client', label: 'Клиенти', types: ['client'] },
  { key: 'box', label: 'Кутии', types: ['box'] },
  { key: 'closure', label: 'Муфи', types: ['closure'] },
  { key: 'cabinet', label: 'Шкафове', types: ['cabinet'] },
  { key: 'olt', label: 'OLT и ODF', types: ['olt', 'odf'] },
  { key: 'infra', label: 'Стълбове и шахти', types: ['pole', 'manhole', 'slack', 'other'] },
];

function allTypesOn(layers) { return TYPE_ORDER.every(t => layers[t] !== false); }
function groupOn(layers, g) { return g.types.every(t => layers[t] !== false); }

/** Текст за бутона на картата, напр. „Кутии + Клиенти“; '' ако се вижда всичко */
function filterLabel(layers) {
  if (allTypesOn(layers)) return '';
  const on = ONLY_GROUPS.filter(g => groupOn(layers, g)).map(g => g.label);
  if (!on.length) return 'нищо';
  return on.length <= 3 ? on.join(' + ') : `${on.length} вида`;
}

/** Докосване на група: първото показва само нея, следващите добавят/махат */
function toggleGroup(key) {
  const g = ONLY_GROUPS.find(x => x.key === key);
  if (!g) return;
  const l = Object.assign({}, Settings.get('layers'));
  if (allTypesOn(l)) {
    TYPE_ORDER.forEach(t => { l[t] = g.types.includes(t); });
  } else {
    const on = groupOn(l, g);
    g.types.forEach(t => { l[t] = !on; });
    if (TYPE_ORDER.every(t => l[t] === false)) TYPE_ORDER.forEach(t => { l[t] = true; });
  }
  applyLayers(l);
}

function showAllTypes() {
  const l = Object.assign({}, Settings.get('layers'));
  TYPE_ORDER.forEach(t => { l[t] = true; });
  applyLayers(l);
}

function applyLayers(l) {
  Settings.set('layers', l);
  MapView.render();
  if (typeof Areas !== 'undefined') Areas.paintBar();
}

/** Източници за картата */
const TILE_SOURCES = {
  osm: { label: 'OpenStreetMap', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', max: 19, attr: '© OpenStreetMap' },
  vector: { label: 'Векторна (OpenFreeMap) — може и без интернет', vector: true, max: 22 },
  hot: { label: 'OpenStreetMap (хуманитарна)', url: 'https://tile-{s}.openstreetmap.fr/hot/{z}/{x}/{y}.png', max: 19, attr: '© OpenStreetMap, HOT' },
  custom: { label: 'Друг адрес (въведи ръчно)', url: '', max: 20, attr: '' },
};

/* ---------------------------------------------------------------- иконки (SVG) */

const I = (d, extra) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" ${extra || ''}/></svg>`;
const ICONS = {
  qr: I('M3 11h8V3H3v8zm2-6h4v4H5V5zM3 21h8v-8H3v8zm2-6h4v4H5v-4zM13 3v8h8V3h-8zm6 6h-4V5h4v4zM13 13h2v2h-2zM15 15h2v2h-2zM13 17h2v2h-2zM17 17h2v2h-2zM19 19h2v2h-2zM15 19h2v2h-2zM17 13h2v2h-2zM19 15h2v2h-2z'),
  repair: I('M22.7 19l-9.1-9.1c.9-2.3.4-5-1.5-6.9-2-2-5-2.4-7.4-1.3L9 6 6 9 1.6 4.7C.4 7.1.9 10.1 2.9 12.1c1.9 1.9 4.6 2.4 6.9 1.5l9.1 9.1c.4.4 1 .4 1.4 0l2.3-2.3c.5-.4.5-1.1.1-1.4z'),
  phone: I('M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1-9.4 0-17-7.6-17-17 0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1L6.6 10.8z'),
  alert: I('M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z'),
  menu: I('M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z'),
  search: I('M15.5 14h-.8l-.3-.3A6.5 6.5 0 1 0 9.5 16a6.5 6.5 0 0 0 4.2-1.6l.3.3v.8l5 5 1.5-1.5-5-5zm-6 0a4.5 4.5 0 1 1 0-9 4.5 4.5 0 0 1 0 9z'),
  plus: I('M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z'),
  locate: I('M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm9 3h-2.1A7 7 0 0 0 13 5.1V3h-2v2.1A7 7 0 0 0 5.1 11H3v2h2.1A7 7 0 0 0 11 18.9V21h2v-2.1a7 7 0 0 0 5.9-5.9H21v-2zm-9 6a5 5 0 1 1 0-10 5 5 0 0 1 0 10z'),
  layers: I('M12 16.5 4.6 10.8 3 12l9 7 9-7-1.6-1.2L12 16.5zM12 14l9-7-9-7-9 7 9 7z', 'transform="translate(0 2)"'),
  close: I('M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z'),
  back: I('M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z'),
  edit: I('M3 17.2V21h3.8L17.8 9.9l-3.7-3.7L3 17.2zM20.7 7a1 1 0 0 0 0-1.4l-2.3-2.3a1 1 0 0 0-1.4 0l-1.8 1.8 3.7 3.7L20.7 7z'),
  del: I('M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z'),
  nav: I('M21.7 11.3 12.7 2.3a1 1 0 0 0-1.4 0l-9 9a1 1 0 0 0 0 1.4l9 9a1 1 0 0 0 1.4 0l9-9a1 1 0 0 0 0-1.4zM14 14.5V12h-4v3H8v-4a1 1 0 0 1 1-1h5V7.5l3.5 3.5-3.5 3.5z'),
  share: I('M18 16.1c-.8 0-1.4.3-2 .8l-7.1-4.2c.1-.2.1-.5.1-.7s0-.5-.1-.7L16 7.2c.5.5 1.2.8 2 .8a3 3 0 1 0-3-3c0 .2 0 .5.1.7L8 9.8A3 3 0 1 0 6 15c.8 0 1.5-.3 2-.8l7.1 4.2c-.1.2-.1.4-.1.6a2.9 2.9 0 1 0 3-2.9z'),
  camera: I('M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2 7.2 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3.2L15 2H9zm3 15a5 5 0 1 1 0-10 5 5 0 0 1 0 10z'),
  image: I('M21 19V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2zM8.5 13.5l2.5 3 3.5-4.5 4.5 6H5l3.5-4.5z'),
  check: I('M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z'),
  sync: I('M12 4V1L8 5l4 4V6a6 6 0 0 1 5.7 7.9l1.5 1.5A8 8 0 0 0 12 4zm0 14a6 6 0 0 1-5.7-7.9L4.8 8.6A8 8 0 0 0 12 20v3l4-4-4-4v3z'),
  cloudOk: I('M19.4 10A7.5 7.5 0 0 0 5.4 8 6 6 0 0 0 6 20h13a5 5 0 0 0 .4-10zM10 17l-3.5-3.5 1.4-1.4 2.1 2.1 5.2-5.2 1.4 1.4L10 17z'),
  cloudOff: I('M19.4 10A7.5 7.5 0 0 0 7.8 5.4l1.5 1.5A5.5 5.5 0 0 1 17.5 11v.5H19a3 3 0 0 1 1.3 5.7l1.5 1.5A5 5 0 0 0 19.4 10zM3 5.3l2.8 2.7A6 6 0 0 0 6 20h11.7l2 2 1.3-1.3L4.3 4 3 5.3zM7.7 10l8 8H6a4 4 0 0 1 0-8h1.7z'),
  route: I('M19 15.2V5a3 3 0 0 0-6 0v14a1 1 0 0 1-2 0V8.8a3 3 0 1 0-2 0V19a3 3 0 0 0 6 0V5a1 1 0 0 1 2 0v10.2a3 3 0 1 0 2 0z'),
  undo: I('M12.5 8c-2.6 0-5 1-6.9 2.6L2 7v9h9l-3.6-3.6A8 8 0 0 1 20.1 16l2.4-.8A10.5 10.5 0 0 0 12.5 8z'),
  list: I('M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z'),
  stats: I('M5 9.2h3V19H5zM10.6 5h2.8v14h-2.8zm5.6 8H19v6h-2.8z'),
  settings: I('M19.1 12.9a7 7 0 0 0 0-1.8l2-1.6-2-3.4-2.4 1a7 7 0 0 0-1.6-.9L14.8 3h-4l-.4 2.6c-.6.2-1.1.5-1.6.9l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 1.8l-2 1.6 2 3.4 2.4-1c.5.4 1 .7 1.6.9l.4 2.6h4l.4-2.6c.6-.2 1.1-.5 1.6-.9l2.4 1 2-3.4-2-1.6zM12.8 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z'),
  help: I('M11 18h2v-2h-2v2zm1-16a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm0-14a4 4 0 0 0-4 4h2a2 2 0 1 1 4 0c0 2-3 1.8-3 5h2c0-2.3 3-2.5 3-5a4 4 0 0 0-4-4z'),
  download: I('M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z'),
  upload: I('M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z'),
  link: I('M3.9 12A3.1 3.1 0 0 1 7 8.9h4V7H7a5 5 0 0 0 0 10h4v-1.9H7A3.1 3.1 0 0 1 3.9 12zM8 13h8v-2H8v2zm9-6h-4v1.9h4a3.1 3.1 0 0 1 0 6.2h-4V17h4a5 5 0 0 0 0-10z'),
  move: I('M10 9h4V6h3l-5-5-5 5h3v3zm-1 1H6V7l-5 5 5 5v-3h3v-4zm14 2-5-5v3h-3v4h3v3l5-5zm-9 3h-4v3H7l5 5 5-5h-3v-3z'),
  eye: I('M12 4.5C7 4.5 2.7 7.6 1 12c1.7 4.4 6 7.5 11 7.5s9.3-3.1 11-7.5c-1.7-4.4-6-7.5-11-7.5zM12 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'),
  cable: I('M20 5V4a1 1 0 0 0-1-1h-2a1 1 0 0 0-1 1v1h-1v4a1 1 0 0 0 1 1h1v7a2 2 0 0 1-4 0V7a4 4 0 0 0-8 0v7H4a1 1 0 0 0-1 1v4h1v1a1 1 0 0 0 1 1h2a1 1 0 0 0 1-1v-1h1v-4a1 1 0 0 0-1-1H7V7a2 2 0 0 1 4 0v10a4 4 0 0 0 8 0v-7h1a1 1 0 0 0 1-1V5h-1z'),
  print: I('M19 8H5a3 3 0 0 0-3 3v6h4v4h12v-4h4v-6a3 3 0 0 0-3-3zm-3 11H8v-5h8v5zm3-7a1 1 0 1 1 0-2 1 1 0 0 1 0 2zm-1-9H6v4h12V3z'),
  area: I('M20.5 3l-.2.1L15 5.1 9 3 3.4 4.9a.5.5 0 0 0-.4.5v15.1a.5.5 0 0 0 .5.5l.2-.1L9 18.9l6 2.1 5.6-1.9a.5.5 0 0 0 .4-.5V3.5a.5.5 0 0 0-.5-.5zM15 19l-6-2.1V5l6 2.1V19z'),
  gps: I('M12 2a7 7 0 0 0-7 7c0 5.3 7 13 7 13s7-7.7 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z'),
};

/** SVG за маркерите на картата */
function markerSvg(type, opts) {
  const t = TYPES[type] || TYPES.other;
  const c = t.color;
  const stroke = opts && opts.warn ? '#D50000' : '#FFFFFF';
  const sw = opts && opts.warn ? 2.5 : 2;
  const txt = (s, size, y) => `<text x="16" y="${y || 20.5}" text-anchor="middle" font-size="${size}" font-weight="700" font-family="Arial,sans-serif" fill="#fff">${s}</text>`;
  switch (type) {
    case 'olt':
      return `<svg viewBox="0 0 32 32" width="34" height="34"><rect x="2" y="5" width="28" height="22" rx="5" fill="${c}" stroke="${stroke}" stroke-width="${sw}"/>${txt('OLT', 10, 19.5)}</svg>`;
    case 'odf':
      return `<svg viewBox="0 0 32 32" width="32" height="32"><rect x="2" y="5" width="28" height="22" rx="3" fill="${c}" stroke="${stroke}" stroke-width="${sw}"/>${txt('ODF', 10, 19.5)}</svg>`;
    case 'cabinet':
      return `<svg viewBox="0 0 32 32" width="30" height="30"><rect x="5" y="3" width="22" height="26" rx="3" fill="${c}" stroke="${stroke}" stroke-width="${sw}"/>${txt(TYPES.cabinet.short, TYPES.cabinet.short.length > 2 ? 8 : 10, 20)}</svg>`;
    case 'closure':
      return `<svg viewBox="0 0 32 32" width="28" height="28"><ellipse cx="16" cy="16" rx="13" ry="11" fill="${c}" stroke="${stroke}" stroke-width="${sw}"/>${txt(TYPES.closure.short, TYPES.closure.short.length > 1 ? 10 : 12, TYPES.closure.short.length > 1 ? 20 : 20.5)}</svg>`;
    case 'box':
      return `<svg viewBox="0 0 32 32" width="28" height="28"><rect x="4" y="4" width="24" height="24" rx="4" fill="${c}" stroke="${stroke}" stroke-width="${sw}"/>${txt(TYPES.box.short, 13, 21)}</svg>`;
    case 'client':
      return `<svg viewBox="0 0 32 32" width="22" height="22"><circle cx="16" cy="16" r="13" fill="${c}" stroke="${stroke}" stroke-width="${sw + 0.5}"/><path d="M16 8.5 8.5 15h2.2v7.5h3.8v-5h3v5h3.8V15h2.2z" fill="#fff"/></svg>`;
    case 'pole':
      return `<svg viewBox="0 0 32 32" width="18" height="18"><circle cx="16" cy="16" r="10" fill="${c}" stroke="#fff" stroke-width="3"/></svg>`;
    case 'manhole':
      return `<svg viewBox="0 0 32 32" width="20" height="20"><rect x="5" y="5" width="22" height="22" rx="2" fill="${c}" stroke="#fff" stroke-width="3"/><path d="M9 12h14M9 16h14M9 20h14" stroke="#fff" stroke-width="1.6"/></svg>`;
    case 'slack':
      return `<svg viewBox="0 0 32 32" width="22" height="22"><circle cx="16" cy="16" r="12" fill="#fff" stroke="${c}" stroke-width="3"/><circle cx="16" cy="16" r="6.5" fill="none" stroke="${c}" stroke-width="3"/></svg>`;
    default:
      return `<svg viewBox="0 0 32 32" width="22" height="22"><path d="M16 3 29 16 16 29 3 16z" fill="${c}" stroke="#fff" stroke-width="2.5"/></svg>`;
  }
}

/** Малка иконка за списъци */
function typeBadge(type) {
  const t = TYPES[type] || TYPES.other;
  return `<span class="tbadge" style="background:${t.color}">${esc(t.short || t.label[0])}</span>`;
}
