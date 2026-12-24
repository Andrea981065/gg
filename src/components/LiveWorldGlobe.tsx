import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Globe2, RotateCcw, ArrowRight, MapPin, Layers } from 'lucide-react';
import type { BusinessRecord, TimeOfDayPhase } from '../types';

interface LiveWorldGlobeProps {
  businesses: BusinessRecord[];
  selectedBusinessId?: string;
  selectedCountry?: string;
  activePhase?: TimeOfDayPhase;
  onSelectCountry?: (country: string) => void;
  onSelectBusinessForTree: (b: BusinessRecord) => void;
  onFilterCountry: (country: string) => void;
  autopilotActive?: boolean;
}

const GLOBE_CONTOUR_PALETTE: Record<
  TimeOfDayPhase,
  {
    inactiveStroke: string;
    activeStroke: string;
    selectedStroke: string;
    gridStroke: string;
    wireframeHex: number;
    wireframeOpacity: number;
    rimRgb: [number, number, number];
    rimOpacity: number;
    orbitHex: number;
    orbitOpacity: number;
    starHex: number;
    starOpacity: number;
    selectedBeaconHex: number;
    arcHex: number;
  }
> = {
  morning: {
    inactiveStroke: 'rgba(146, 64, 14, 0.56)',
    activeStroke: '#b45309',
    selectedStroke: '#78350f',
    gridStroke: 'rgba(180, 83, 9, 0.16)',
    wireframeHex: 0xb45309,
    wireframeOpacity: 0.1,
    rimRgb: [0.706, 0.325, 0.035],
    rimOpacity: 0.65,
    orbitHex: 0xb45309,
    orbitOpacity: 0.42,
    starHex: 0x92400e,
    starOpacity: 0.24,
    selectedBeaconHex: 0x78350f,
    arcHex: 0xb45309,
  },
  afternoon: {
    inactiveStroke: 'rgba(6, 95, 70, 0.56)',
    activeStroke: '#047857',
    selectedStroke: '#064e3b',
    gridStroke: 'rgba(5, 150, 105, 0.16)',
    wireframeHex: 0x047857,
    wireframeOpacity: 0.1,
    rimRgb: [0.016, 0.471, 0.341],
    rimOpacity: 0.65,
    orbitHex: 0x047857,
    orbitOpacity: 0.42,
    starHex: 0x065f46,
    starOpacity: 0.24,
    selectedBeaconHex: 0x064e3b,
    arcHex: 0x047857,
  },
  evening: {
    inactiveStroke: 'rgba(245, 158, 11, 0.50)',
    activeStroke: '#fbbf24',
    selectedStroke: '#fef08a',
    gridStroke: 'rgba(245, 158, 11, 0.15)',
    wireframeHex: 0xf59e0b,
    wireframeOpacity: 0.08,
    rimRgb: [0.984, 0.749, 0.141],
    rimOpacity: 0.72,
    orbitHex: 0xfbbf24,
    orbitOpacity: 0.45,
    starHex: 0xfde68a,
    starOpacity: 0.4,
    selectedBeaconHex: 0xfef08a,
    arcHex: 0xfbbf24,
  },
  night: {
    inactiveStroke: 'rgba(56, 189, 248, 0.50)',
    activeStroke: '#38bdf8',
    selectedStroke: '#bae6fd',
    gridStroke: 'rgba(56, 189, 248, 0.14)',
    wireframeHex: 0x38bdf8,
    wireframeOpacity: 0.08,
    rimRgb: [0.22, 0.741, 0.973],
    rimOpacity: 0.72,
    orbitHex: 0x38bdf8,
    orbitOpacity: 0.45,
    starHex: 0x7dd3fc,
    starOpacity: 0.42,
    selectedBeaconHex: 0xbae6fd,
    arcHex: 0x38bdf8,
  },
};

interface GlobePoint {
  business: BusinessRecord;
  lat: number;
  lon: number;
  kind: 'app' | 'cost' | 'nosite' | 'improvable';
  colorHex: number;
}

interface NationSummary {
  country: string;
  normKey: string;
  count: number;
  appCount: number;
  costCount: number;
  noSiteCount: number;
  avgScore: number;
  lat: number;
  lon: number;
  colorHex: number;
  topBusiness: BusinessRecord;
}

function normalizeCountryKey(raw: string): string {
  const c = (raw || '').trim().toLowerCase();
  if (/^(italia|italy)$/.test(c)) return 'italia';
  if (/^(francia|france)$/.test(c)) return 'francia';
  if (/^(svizzera|switzerland|schweiz|suisse)$/.test(c)) return 'svizzera';
  if (/^(germania|germany|deutschland)$/.test(c)) return 'germania';
  if (/^(spagna|spain|españa|espana)$/.test(c)) return 'spagna';
  if (/^(portogallo|portugal)$/.test(c)) return 'portogallo';
  if (/^(regno unito|uk|united kingdom|great britain)$/.test(c)) return 'regno unito';
  if (/^(irlanda|ireland|éire)$/.test(c)) return 'irlanda';
  if (/^(paesi bassi|olanda|netherlands|nederland)$/.test(c)) return 'paesi bassi';
  if (/^(belgio|belgium|belgië|belgique)$/.test(c)) return 'belgio';
  if (/^(lussemburgo|luxembourg)$/.test(c)) return 'lussemburgo';
  if (/^(monaco|principato di monaco|montecarlo)$/.test(c)) return 'monaco';
  if (/^(austria|österreich)$/.test(c)) return 'austria';
  if (/^(polonia|poland|polska)$/.test(c)) return 'polonia';
  if (/^(repubblica ceca|czechia|czech republic|česko)$/.test(c)) return 'repubblica ceca';
  if (/^(grecia|greece|ελλάδα)$/.test(c)) return 'grecia';
  if (/^(norvegia|norway|norge)$/.test(c)) return 'norvegia';
  if (/^(svezia|sweden|sverige)$/.test(c)) return 'svezia';
  if (/^(danimarca|denmark|danmark)$/.test(c)) return 'danimarca';
  if (/^(finlandia|finland|suomi)$/.test(c)) return 'finlandia';
  if (/^(stati uniti|usa|united states|united states of america)$/.test(c)) return 'stati uniti';
  if (/^(canada)$/.test(c)) return 'canada';
  if (/^(messico|mexico|méxico)$/.test(c)) return 'messico';
  if (/^(brasile|brazil|brasil)$/.test(c)) return 'brasile';
  if (/^(argentina)$/.test(c)) return 'argentina';
  if (/^(cile|chile)$/.test(c)) return 'cile';
  if (/^(colombia)$/.test(c)) return 'colombia';
  if (/^(perù|peru)$/.test(c)) return 'peru';
  if (/^(emirati arabi uniti|uae|united arab emirates|emirati)$/.test(c)) return 'emirati arabi uniti';
  if (/^(singapore)$/.test(c)) return 'singapore';
  if (/^(giappone|japan|日本)$/.test(c)) return 'giappone';
  if (/^(corea del sud|south korea|korea)$/.test(c)) return 'corea del sud';
  if (/^(australia)$/.test(c)) return 'australia';
  if (/^(nuova zelanda|new zealand)$/.test(c)) return 'nuova zelanda';
  if (/^(turchia|turkey|türkiye)$/.test(c)) return 'turchia';
  if (/^(thailandia|thailand)$/.test(c)) return 'thailandia';
  if (/^(malaysia)$/.test(c)) return 'malaysia';
  if (/^(india)$/.test(c)) return 'india';
  if (/^(vietnam|việt nam)$/.test(c)) return 'vietnam';
  if (/^(sudafrica|south africa)$/.test(c)) return 'sudafrica';
  if (/^(marocco|morocco|maroc)$/.test(c)) return 'marocco';
  if (/^(kenya)$/.test(c)) return 'kenya';
  return c;
}

const COUNTRY_CENTROIDS: Record<string, [number, number]> = {
  italia: [42.5, 12.5],
  francia: [46.6, 2.2],
  svizzera: [46.8, 8.2],
  germania: [51.1, 10.4],
  spagna: [40.4, -3.7],
  portogallo: [39.5, -8.0],
  'regno unito': [54.0, -2.5],
  irlanda: [53.1, -7.7],
  'paesi bassi': [52.1, 5.3],
  belgio: [50.5, 4.4],
  lussemburgo: [49.8, 6.1],
  monaco: [43.73, 7.42],
  austria: [47.5, 14.5],
  polonia: [52.0, 19.1],
  'repubblica ceca': [49.8, 15.5],
  grecia: [39.0, 22.0],
  norvegia: [61.5, 9.5],
  svezia: [62.0, 15.5],
  danimarca: [56.2, 9.5],
  finlandia: [63.5, 26.0],
  'stati uniti': [39.5, -98.3],
  canada: [56.1, -106.3],
  messico: [23.6, -102.5],
  brasile: [-14.2, -51.9],
  argentina: [-38.4, -63.6],
  cile: [-33.5, -70.6],
  colombia: [4.6, -74.1],
  peru: [-12.0, -77.0],
  'emirati arabi uniti': [24.3, 54.4],
  singapore: [1.35, 103.8],
  giappone: [36.2, 138.2],
  'corea del sud': [36.5, 127.8],
  australia: [-25.3, 133.8],
  'nuova zelanda': [-41.3, 174.8],
  turchia: [38.9, 35.2],
  thailandia: [15.8, 100.9],
  malaysia: [4.2, 101.9],
  india: [20.6, 78.9],
  vietnam: [14.1, 108.3],
  sudafrica: [-30.6, 22.9],
  marocco: [31.8, -7.1],
  kenya: [-1.3, 36.8],
};

// Backdrop continental outlines for regions without explicit per-country polygons
const BACKDROP_LANDMASSES: Array<Array<[number, number]>> = [
  // Greenland
  [[-52, 60], [-42, 60], [-22, 70], [-18, 78], [-32, 83], [-58, 82], [-70, 76], [-56, 68]],
  // Eastern Europe / Eurasia / China / Middle East base
  [
    [24, 54], [30, 60], [32, 68], [58, 69], [72, 72], [100, 76], [130, 72], [160, 70], [178, 66],
    [162, 60], [156, 51], [141, 53], [132, 43], [125, 40], [122, 31], [116, 23], [108, 21], [98, 25],
    [88, 28], [76, 35], [64, 37], [54, 38], [46, 40], [42, 43], [36, 47], [28, 46], [24, 50],
  ],
  // Middle East / Arabian Peninsula base
  [[35, 33], [44, 37], [48, 30], [56, 26], [59, 22], [52, 16], [44, 13], [39, 21], [35, 29]],
  // Central & North Africa backdrop
  [
    [-17, 15], [-13, 28], [-6, 36], [10, 37], [12, 33], [25, 32], [33, 31], [43, 12], [51, 12],
    [45, 2], [40, -11], [35, -24], [28, -33], [18, -35], [14, -22], [12, -12], [9, 4], [2, 6],
    [-8, 5], [-16, 11],
  ],
  // Madagascar
  [[44, -25], [47, -25], [50, -15], [49, -12], [44, -18]],
  // Indonesia / New Guinea
  [[96, 5], [105, -6], [114, -8], [105, -2]],
  [[109, 2], [118, 4], [117, -3], [110, -3]],
  [[132, -2], [142, -3], [150, -9], [140, -8], [132, -5]],
];

// Explicit per-nation polygons [lon, lat] so the 3D globe visibly divides the world by nations
const NATION_POLYGONS: Array<{ key: string; label: string; shade: number; rings: Array<Array<[number, number]>> }> = [
  // Europe Nations
  { key: 'portogallo', label: 'Portogallo', shade: 0, rings: [[[-9.5, 37.0], [-9.3, 41.9], [-6.2, 41.9], [-7.0, 38.8], [-7.4, 37.1]]] },
  { key: 'spagna', label: 'Spagna', shade: 1, rings: [[[-9.3, 41.9], [-9.1, 43.5], [-1.8, 43.4], [3.3, 42.4], [0.2, 38.7], [-5.4, 36.0], [-7.4, 37.1], [-7.0, 38.8], [-6.2, 41.9]]] },
  { key: 'francia', label: 'Francia', shade: 2, rings: [[[-4.8, 48.4], [-1.8, 49.6], [2.5, 51.1], [6.0, 49.5], [8.2, 48.9], [7.5, 47.5], [6.1, 46.2], [7.6, 43.8], [3.3, 42.4], [-1.8, 43.4], [-1.2, 46.2]]] },
  { key: 'regno unito', label: 'Regno Unito', shade: 0, rings: [[[-5.7, 50.1], [-4.8, 54.6], [-6.0, 58.5], [-2.1, 57.7], [-1.5, 55.2], [1.7, 52.5], [1.4, 51.1], [-3.2, 50.6]]] },
  { key: 'irlanda', label: 'Irlanda', shade: 1, rings: [[[-10.4, 51.5], [-9.8, 54.3], [-6.2, 55.2], [-6.0, 52.2]]] },
  { key: 'belgio', label: 'Belgio', shade: 1, rings: [[[2.5, 51.1], [5.0, 51.5], [6.1, 50.4], [5.8, 49.5], [3.1, 50.3]]] },
  { key: 'paesi bassi', label: 'Paesi Bassi', shade: 2, rings: [[[3.4, 51.4], [4.8, 53.4], [7.1, 53.2], [6.8, 51.8], [5.0, 51.5]]] },
  { key: 'svizzera', label: 'Svizzera', shade: 0, rings: [[[6.0, 46.2], [6.9, 47.4], [9.6, 47.6], [10.5, 46.6], [9.0, 45.8], [7.2, 45.9]]] },
  { key: 'italia', label: 'Italia', shade: 1, rings: [[[6.6, 45.1], [7.6, 43.8], [10.0, 44.1], [12.4, 41.8], [15.6, 38.0], [18.5, 40.1], [16.2, 41.9], [14.0, 42.8], [12.5, 44.5], [13.8, 45.7], [12.2, 46.9], [9.5, 46.5], [7.5, 46.0]], [[12.4, 37.9], [15.6, 38.2], [15.1, 36.7], [12.6, 37.5]], [[8.2, 40.9], [9.8, 41.2], [9.6, 39.0], [8.3, 39.2]]] },
  { key: 'germania', label: 'Germania', shade: 2, rings: [[[6.0, 50.4], [7.1, 53.5], [9.0, 54.9], [14.2, 54.0], [14.8, 51.0], [12.2, 50.2], [13.8, 48.5], [10.2, 47.4], [7.6, 47.6], [8.2, 48.9], [6.3, 49.5]]] },
  { key: 'austria', label: 'Austria', shade: 0, rings: [[[9.6, 47.5], [12.2, 47.8], [14.5, 48.8], [17.1, 48.1], [16.1, 46.8], [13.5, 46.5], [10.5, 46.8]]] },
  { key: 'polonia', label: 'Polonia', shade: 1, rings: [[[14.2, 53.9], [19.6, 54.4], [23.9, 53.8], [23.9, 49.5], [18.8, 49.6], [14.9, 51.0]]] },
  { key: 'repubblica ceca', label: 'Rep. Ceca', shade: 2, rings: [[[12.2, 50.2], [14.9, 51.0], [18.8, 49.6], [16.9, 48.7], [13.8, 48.6]]] },
  { key: 'grecia', label: 'Grecia', shade: 2, rings: [[[19.9, 39.7], [21.5, 41.4], [26.2, 41.6], [24.0, 38.0], [22.5, 36.5], [21.2, 37.9]]] },
  { key: 'danimarca', label: 'Danimarca', shade: 0, rings: [[[8.1, 55.0], [8.6, 57.1], [10.6, 57.7], [12.6, 56.0], [11.5, 54.8], [9.2, 54.9]]] },
  { key: 'norvegia', label: 'Norvegia', shade: 1, rings: [[[5.0, 59.0], [5.5, 62.5], [10.5, 65.5], [16.5, 69.5], [28.0, 71.1], [30.5, 69.8], [19.0, 67.5], [12.0, 62.0], [10.8, 59.2]]] },
  { key: 'svezia', label: 'Svezia', shade: 2, rings: [[[11.2, 58.8], [12.2, 62.0], [18.5, 67.5], [24.1, 65.8], [18.6, 60.2], [16.5, 56.2], [12.8, 55.4]]] },
  { key: 'finlandia', label: 'Finlandia', shade: 0, rings: [[[21.0, 60.4], [21.3, 64.5], [25.0, 65.8], [22.0, 69.0], [28.8, 70.0], [31.0, 65.0], [28.5, 60.7]]] },

  // North & South America Nations
  { key: 'canada', label: 'Canada', shade: 1, rings: [[[-141.0, 60.2], [-141.0, 69.6], [-115.0, 71.5], [-85.0, 68.0], [-64.0, 60.0], [-55.6, 52.0], [-66.0, 44.8], [-79.0, 43.2], [-95.0, 49.0], [-123.0, 49.0], [-133.0, 54.5]]] },
  { key: 'stati uniti', label: 'Stati Uniti', shade: 2, rings: [[[-124.7, 48.4], [-95.0, 49.0], [-79.0, 43.5], [-67.0, 45.0], [-74.0, 40.5], [-81.0, 30.5], [-80.2, 25.2], [-89.0, 29.5], [-97.2, 26.0], [-106.5, 31.8], [-117.1, 32.5], [-124.2, 41.8]], [[-166.0, 60.0], [-160.0, 71.0], [-141.0, 69.6], [-141.0, 60.2], [-152.0, 59.0]]] },
  { key: 'messico', label: 'Messico', shade: 0, rings: [[[-117.1, 32.5], [-106.5, 31.8], [-97.2, 26.0], [-96.0, 19.2], [-87.1, 21.4], [-92.2, 14.6], [-105.4, 20.5], [-112.5, 27.5]]] },
  { key: 'colombia', label: 'Colombia', shade: 1, rings: [[[-77.8, 8.6], [-72.0, 12.2], [-67.5, 6.2], [-70.0, -4.0], [-78.8, 1.5]]] },
  { key: 'peru', label: 'Perù', shade: 2, rings: [[[-81.3, -4.8], [-75.0, -1.0], [-70.0, -4.0], [-69.0, -17.5], [-77.5, -12.0]]] },
  { key: 'brasile', label: 'Brasile', shade: 0, rings: [[[-70.0, -4.0], [-60.5, 4.5], [-50.0, 1.5], [-35.0, -6.2], [-38.5, -14.5], [-40.5, -22.2], [-53.5, -33.7], [-57.6, -25.5], [-60.0, -18.0], [-69.0, -11.0]]] },
  { key: 'cile', label: 'Cile', shade: 1, rings: [[[-70.4, -18.3], [-68.0, -23.0], [-70.2, -38.0], [-74.5, -52.5], [-68.5, -55.0], [-72.0, -44.0], [-71.5, -30.0]]] },
  { key: 'argentina', label: 'Argentina', shade: 2, rings: [[[-68.0, -23.0], [-57.6, -25.5], [-53.8, -28.0], [-58.0, -37.5], [-65.0, -45.0], [-68.5, -55.0], [-72.0, -44.0], [-70.2, -33.0]]] },

  // Asia-Pacific, Middle East & Africa Featured Nations
  { key: 'turchia', label: 'Turchia', shade: 0, rings: [[[26.3, 41.6], [35.5, 42.0], [43.5, 41.0], [44.2, 37.3], [36.0, 36.2], [27.2, 37.0]]] },
  { key: 'emirati arabi uniti', label: 'EAU', shade: 1, rings: [[[51.6, 24.0], [56.3, 26.0], [56.3, 24.2], [55.0, 22.7], [51.6, 23.0]]] },
  { key: 'india', label: 'India', shade: 2, rings: [[[68.2, 23.5], [75.0, 32.5], [79.5, 31.0], [88.5, 27.5], [96.5, 28.0], [92.5, 22.0], [88.0, 21.6], [80.2, 13.0], [77.5, 8.1], [72.8, 19.0]]] },
  { key: 'thailandia', label: 'Thailandia', shade: 0, rings: [[[98.0, 19.8], [102.8, 18.2], [105.4, 15.2], [102.8, 12.0], [100.3, 13.5], [99.0, 7.0], [101.8, 6.2], [98.2, 10.5]]] },
  { key: 'vietnam', label: 'Vietnam', shade: 1, rings: [[[102.5, 22.8], [107.8, 21.5], [109.4, 13.0], [105.0, 8.6], [104.5, 10.5], [107.5, 16.5], [104.0, 20.5]]] },
  { key: 'malaysia', label: 'Malaysia', shade: 2, rings: [[[100.2, 6.4], [103.5, 4.5], [104.2, 1.4], [101.0, 2.5]], [[110.0, 1.5], [118.8, 5.8], [118.2, 4.2], [112.0, 1.2]]] },
  { key: 'giappone', label: 'Giappone', shade: 1, rings: [[[130.5, 31.5], [136.0, 34.0], [140.8, 36.2], [141.5, 41.2], [145.3, 43.4], [141.8, 45.4], [139.5, 38.5], [132.5, 34.8]]] },
  { key: 'corea del sud', label: 'Corea del Sud', shade: 0, rings: [[[126.2, 37.8], [128.6, 38.5], [129.5, 35.2], [126.5, 34.4]]] },
  { key: 'australia', label: 'Australia', shade: 2, rings: [[[114.0, -22.0], [122.0, -17.0], [131.0, -12.0], [142.0, -11.0], [146.0, -18.0], [153.5, -27.0], [150.0, -37.5], [140.0, -38.0], [134.0, -33.0], [122.0, -34.0], [115.0, -34.0], [113.5, -26.0]]] },
  { key: 'nuova zelanda', label: 'Nuova Zelanda', shade: 1, rings: [[[166.5, -46.2], [174.0, -41.2], [178.5, -37.6], [173.0, -34.6], [170.5, -42.0]]] },
  { key: 'marocco', label: 'Marocco', shade: 0, rings: [[[-13.0, 27.6], [-5.5, 35.8], [-2.2, 35.0], [-4.5, 30.0], [-9.5, 29.5]]] },
  { key: 'kenya', label: 'Kenya', shade: 1, rings: [[[34.0, 4.5], [41.5, 3.8], [41.5, -1.6], [39.2, -4.6], [34.1, -0.5]]] },
  { key: 'sudafrica', label: 'Sudafrica', shade: 2, rings: [[[16.8, -28.6], [22.0, -25.0], [31.5, -22.4], [32.8, -27.5], [28.0, -33.5], [18.4, -34.4]]] },
];

// Reusable math objects (zero allocations in tick loop)
const _vec3 = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _vec3C = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _quat = new THREE.Quaternion();
const _mat4 = new THREE.Matrix4();
const _scaleVec = new THREE.Vector3();
const _color = new THREE.Color();
const _targetDir = new THREE.Vector3();
const _camGoal = new THREE.Vector3();

function latLonToVector3(lat: number, lon: number, radius: number, out = new THREE.Vector3()): THREE.Vector3 {
  const phi = THREE.MathUtils.degToRad(lon + 180);
  const theta = THREE.MathUtils.degToRad(90 - lat);
  out.set(
    -radius * Math.cos(phi) * Math.sin(theta),
    radius * Math.cos(theta),
    radius * Math.sin(phi) * Math.sin(theta)
  );
  return out;
}

function hashJitter(seed: string): [number, number] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const latOff = (((h & 0xff) / 255) - 0.5) * 1.8;
  const lonOff = ((((h >> 8) & 0xff) / 255) - 0.5) * 2.2;
  return [latOff, lonOff];
}

function resolveCoords(b: BusinessRecord): [number, number] | null {
  if (typeof b.lat === 'number' && typeof b.lon === 'number' && !Number.isNaN(b.lat) && !Number.isNaN(b.lon)) {
    return [b.lat, b.lon];
  }
  const key = normalizeCountryKey(b.country || '');
  const centroid = COUNTRY_CENTROIDS[key];
  if (centroid) {
    const [jLat, jLon] = hashJitter(b.id || b.name + b.city);
    return [centroid[0] + jLat, centroid[1] + jLon];
  }
  return null;
}

function classifyPoint(b: BusinessRecord): { kind: GlobePoint['kind']; colorHex: number } {
  const isApp = b.recommended_category === 'custom_app' || b.opportunities.some((o) => o.startsWith('APP/Software'));
  if (isApp) return { kind: 'app', colorHex: 0x22d3ee };
  if (b.recommended_category === 'cost_reduction' || b.score_breakdown?.costReductionOpportunity) {
    return { kind: 'cost', colorHex: 0x10b981 };
  }
  if (b.presence_category === 'A' || b.presence_category === 'B') {
    return { kind: 'nosite', colorHex: 0xf59e0b };
  }
  return { kind: 'improvable', colorHex: 0x60a5fa };
}

function createNationDividedEarthTexture(
  activeNormKeys: Set<string>,
  selectedNormKey: string,
  phase: TimeOfDayPhase
): THREE.CanvasTexture {
  const width = 2048;
  const height = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const palette = GLOBE_CONTOUR_PALETTE[phase] || GLOBE_CONTOUR_PALETTE.morning;

  const projectX = (lon: number) => ((lon + 180) / 360) * width;
  const projectY = (lat: number) => ((90 - lat) / 180) * height;

  // Transparent background: zero ocean fill ("mondo non colorato ma il contorno stesso colore")
  ctx.clearRect(0, 0, width, height);

  // Subtle lat/lon contour grid
  ctx.strokeStyle = palette.gridStroke;
  ctx.lineWidth = 1;
  for (let lon = -165; lon <= 165; lon += 15) {
    const x = projectX(lon);
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let lat = -75; lat <= 75; lat += 15) {
    const y = projectY(lat);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Backdrop continental coastlines (contour stroke only, zero fill)
  ctx.strokeStyle = palette.inactiveStroke;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = 'round';
  for (const poly of BACKDROP_LANDMASSES) {
    ctx.beginPath();
    poly.forEach(([lon, lat], idx) => {
      const x = projectX(lon);
      const y = projectY(lat);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.closePath();
    ctx.stroke();
  }

  // Individual Nation Polygons (pure theme-colored contours, zero land fill)
  for (const nation of NATION_POLYGONS) {
    const isSelected = Boolean(selectedNormKey && nation.key === selectedNormKey);
    const isActive = activeNormKeys.has(nation.key);

    for (const ring of nation.rings) {
      ctx.beginPath();
      ring.forEach(([lon, lat], idx) => {
        const x = projectX(lon);
        const y = projectY(lat);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();

      if (isSelected) {
        ctx.strokeStyle = palette.selectedStroke;
        ctx.lineWidth = 3.8;
      } else if (isActive) {
        ctx.strokeStyle = palette.activeStroke;
        ctx.lineWidth = 2.6;
      } else {
        ctx.strokeStyle = palette.inactiveStroke;
        ctx.lineWidth = 1.5;
      }
      ctx.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

export const LiveWorldGlobe: React.FC<LiveWorldGlobeProps> = ({
  businesses,
  selectedBusinessId,
  selectedCountry = '',
  activePhase = 'morning',
  onSelectCountry,
  onSelectBusinessForTree,
  onFilterCountry,
  autopilotActive = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [viewMode, setViewMode] = useState<'nations' | 'businesses'>('nations');
  const [hoveredNation, setHoveredNation] = useState<NationSummary | null>(null);
  const [hoveredPoint, setHoveredPoint] = useState<GlobePoint | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const selectedNormKey = useMemo(() => normalizeCountryKey(selectedCountry), [selectedCountry]);

  const globePoints = useMemo<GlobePoint[]>(() => {
    const out: GlobePoint[] = [];
    for (const b of businesses.slice(0, 900)) {
      if (selectedNormKey && normalizeCountryKey(b.country) !== selectedNormKey) {
        continue;
      }
      const coords = resolveCoords(b);
      if (!coords) continue;
      const { kind, colorHex } = classifyPoint(b);
      out.push({ business: b, lat: coords[0], lon: coords[1], kind, colorHex });
    }
    return out;
  }, [businesses, selectedNormKey]);

  const nationSummaries = useMemo<NationSummary[]>(() => {
    const grouped = new Map<
      string,
      {
        country: string;
        normKey: string;
        count: number;
        appCount: number;
        costCount: number;
        noSiteCount: number;
        scoreSum: number;
        latSum: number;
        lonSum: number;
        geoCount: number;
        topBusiness: BusinessRecord;
      }
    >();

    for (const b of businesses) {
      const country = (b.country || '').trim();
      if (!country) continue;
      const normKey = normalizeCountryKey(country);
      const cls = classifyPoint(b);
      const hasGeo =
        typeof b.lat === 'number' && typeof b.lon === 'number' && !Number.isNaN(b.lat) && !Number.isNaN(b.lon);

      const cur = grouped.get(normKey);
      if (!cur) {
        grouped.set(normKey, {
          country,
          normKey,
          count: 1,
          appCount: cls.kind === 'app' ? 1 : 0,
          costCount: cls.kind === 'cost' ? 1 : 0,
          noSiteCount: cls.kind === 'nosite' ? 1 : 0,
          scoreSum: b.lead_score,
          latSum: hasGeo ? Number(b.lat) : 0,
          lonSum: hasGeo ? Number(b.lon) : 0,
          geoCount: hasGeo ? 1 : 0,
          topBusiness: b,
        });
      } else {
        cur.count += 1;
        if (cls.kind === 'app') cur.appCount += 1;
        if (cls.kind === 'cost') cur.costCount += 1;
        if (cls.kind === 'nosite') cur.noSiteCount += 1;
        cur.scoreSum += b.lead_score;
        if (hasGeo) {
          cur.latSum += Number(b.lat);
          cur.lonSum += Number(b.lon);
          cur.geoCount += 1;
        }
        if (b.lead_score > cur.topBusiness.lead_score) {
          cur.topBusiness = b;
        }
      }
    }

    const out: NationSummary[] = [];
    for (const item of grouped.values()) {
      const centroid = COUNTRY_CENTROIDS[item.normKey];
      const lat = centroid ? centroid[0] : item.geoCount > 0 ? item.latSum / item.geoCount : 0;
      const lon = centroid ? centroid[1] : item.geoCount > 0 ? item.lonSum / item.geoCount : 0;
      if (lat === 0 && lon === 0 && !centroid && item.geoCount === 0) continue;

      let colorHex = 0x60a5fa;
      if (item.appCount > 0 && item.appCount >= item.costCount) colorHex = 0x22d3ee;
      else if (item.costCount > 0) colorHex = 0x10b981;
      else if (item.noSiteCount >= item.count * 0.5) colorHex = 0xf59e0b;

      out.push({
        country: item.country,
        normKey: item.normKey,
        count: item.count,
        appCount: item.appCount,
        costCount: item.costCount,
        noSiteCount: item.noSiteCount,
        avgScore: Math.round(item.scoreSum / item.count),
        lat,
        lon,
        colorHex,
        topBusiness: item.topBusiness,
      });
    }

    return out.sort((a, b) => b.count - a.count);
  }, [businesses]);

  const activeNationSignature = useMemo(
    () => `${selectedNormKey}::${nationSummaries.map((n) => n.normKey).sort().join(',')}`,
    [nationSummaries, selectedNormKey]
  );

  // Refs for stable Three.js lifecycle
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const pointsRef = useRef<GlobePoint[]>(globePoints);
  pointsRef.current = globePoints;
  const nationsRef = useRef<NationSummary[]>(nationSummaries);
  nationsRef.current = nationSummaries;
  const selectedIdRef = useRef<string | undefined>(selectedBusinessId);
  selectedIdRef.current = selectedBusinessId;
  const selectedNormRef = useRef<string>(selectedNormKey);
  selectedNormRef.current = selectedNormKey;
  const onSelectBizRef = useRef(onSelectBusinessForTree);
  onSelectBizRef.current = onSelectBusinessForTree;
  const onSelectCountryRef = useRef(onSelectCountry);
  onSelectCountryRef.current = onSelectCountry;
  const autopilotRef = useRef(autopilotActive);
  autopilotRef.current = autopilotActive;
  const phaseRef = useRef<TimeOfDayPhase>(activePhase);
  phaseRef.current = activePhase;

  const sceneApiRef = useRef<{
    rebuildBeacons: () => void;
    updateEarthTexture: (normKeys: Set<string>, selNorm: string, phase: TimeOfDayPhase) => void;
    updateThemePalette: (phase: TimeOfDayPhase) => void;
    focusLatLon: (lat: number, lon: number) => void;
    resetView: () => void;
  } | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas').getContext('webgl2');
        if (!probe) return true;
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param) || '');
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: true,
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const width = Math.max(300, container.clientWidth);
    const height = Math.max(320, container.clientHeight);

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = false;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglUnavailable(true);
    };
    const onContextRestored = () => {
      setWebglUnavailable(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = null;
    scene.fog = null;

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 50);
    latLonToVector3(38, 9, 2.75, camera.position);
    camera.lookAt(0, 0, 0);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.minDistance = 1.6;
    controls.maxDistance = 4.2;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.rotateSpeed = 0.65;
    controls.autoRotate = !isSoftwareGl;
    controls.autoRotateSpeed = 0.35;

    // Studio Lighting Rig for beacons
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.15));
    const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.35);
    keyLight.position.set(4, 3, 4);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xffffff, 0.9);
    rimLight.position.set(-4, -1, -4);
    scene.add(rimLight);

    const globeGroup = new THREE.Group();
    scene.add(globeGroup);

    const initialPalette = GLOBE_CONTOUR_PALETTE[phaseRef.current] || GLOBE_CONTOUR_PALETTE.morning;
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    let currentEarthTexture = createNationDividedEarthTexture(
      new Set(nationsRef.current.map((n) => n.normKey)),
      selectedNormRef.current,
      phaseRef.current
    );
    currentEarthTexture.anisotropy = maxAniso;

    const earthGeo = new THREE.SphereGeometry(1, 64, 48);
    // Transparent uncolored contour globe (front hemisphere crisp lines + subtle far hemisphere)
    const earthBackMat = new THREE.MeshBasicMaterial({
      map: currentEarthTexture,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.BackSide,
    });
    const earthBackMesh = new THREE.Mesh(earthGeo, earthBackMat);
    globeGroup.add(earthBackMesh);

    const earthMat = new THREE.MeshBasicMaterial({
      map: currentEarthTexture,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    globeGroup.add(earthMesh);

    // Subtle lat/lon graticule shell
    const gratMat = new THREE.MeshBasicMaterial({
      color: initialPalette.wireframeHex,
      wireframe: true,
      transparent: true,
      opacity: initialPalette.wireframeOpacity,
      depthWrite: false,
    });
    const gratMesh = new THREE.Mesh(new THREE.SphereGeometry(1.002, 24, 16), gratMat);
    globeGroup.add(gratMesh);

    // Crisp outer silhouette contour rim matching theme palette
    const rimUniforms = {
      uColor: {
        value: new THREE.Vector3(
          initialPalette.rimRgb[0],
          initialPalette.rimRgb[1],
          initialPalette.rimRgb[2]
        ),
      },
      uOpacity: { value: initialPalette.rimOpacity },
    };
    const atmosMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      blending: THREE.NormalBlending,
      uniforms: rimUniforms,
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vViewPos;
        void main() {
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          vViewPos = -mvPosition.xyz;
          vNormal = normalize(normalMatrix * normal);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform vec3 uColor;
        uniform float uOpacity;
        varying vec3 vNormal;
        varying vec3 vViewPos;
        void main() {
          vec3 viewDir = normalize(vViewPos);
          float rim = 1.0 - max(0.0, dot(normalize(vNormal), viewDir));
          float edge = smoothstep(0.64, 0.99, rim);
          gl_FragColor = vec4(uColor, edge * uOpacity);
        }
      `,
    });
    const atmosMesh = new THREE.Mesh(new THREE.SphereGeometry(1.007, 48, 36), atmosMat);
    globeGroup.add(atmosMesh);

    // Orbital contour ring
    const orbitMat = new THREE.MeshBasicMaterial({
      color: initialPalette.orbitHex,
      transparent: true,
      opacity: initialPalette.orbitOpacity,
      depthWrite: false,
    });
    const orbitRing = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.003, 8, 128), orbitMat);
    orbitRing.rotation.x = Math.PI * 0.42;
    orbitRing.rotation.y = Math.PI * 0.1;
    globeGroup.add(orbitRing);

    // Ambient contour particles
    const starCount = 220;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 6 + ((i * 73) % 100) * 0.06;
      const theta = ((i * 137.5) % 360) * (Math.PI / 180);
      const phi = Math.acos(1 - (2 * (i + 0.5)) / starCount);
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const starsMat = new THREE.PointsMaterial({
      color: initialPalette.starHex,
      size: 0.032,
      transparent: true,
      opacity: initialPalette.starOpacity,
    });
    scene.add(new THREE.Points(starGeo, starsMat));

    // InstancedMesh 1: Nation Hub Beacons (Mode: 'nations')
    const MAX_NATIONS = 160;
    const nationGeo = new THREE.CylinderGeometry(0.022, 0.012, 1, 12);
    nationGeo.translate(0, 0.5, 0);
    const nationMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.22,
      metalness: 0.45,
      emissive: new THREE.Color(0x0b172a),
      emissiveIntensity: 0.65,
    });
    const nationsMesh = new THREE.InstancedMesh(nationGeo, nationMat, MAX_NATIONS);
    nationsMesh.count = 0;
    nationsMesh.frustumCulled = false;
    nationsMesh.layers.set(1);
    globeGroup.add(nationsMesh);

    // InstancedMesh 2: Individual Company Pins (Mode: 'businesses')
    const MAX_PINS = 900;
    const pinGeo = new THREE.CylinderGeometry(0.011, 0.005, 1, 8);
    pinGeo.translate(0, 0.5, 0);
    const pinMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.25,
      metalness: 0.4,
      emissive: new THREE.Color(0x111827),
      emissiveIntensity: 0.55,
    });
    const pinsMesh = new THREE.InstancedMesh(pinGeo, pinMat, MAX_PINS);
    pinsMesh.count = 0;
    pinsMesh.frustumCulled = false;
    pinsMesh.layers.set(1);
    globeGroup.add(pinsMesh);

    // Expanding Ping Rings Pool
    const PING_SLOTS = 6;
    const ringGeo = new THREE.RingGeometry(0.02, 0.034, 28);
    const pingRings: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phaseOffset: number }> = [];
    for (let i = 0; i < PING_SLOTS; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.visible = false;
      globeGroup.add(mesh);
      pingRings.push({ mesh, mat, phaseOffset: i / PING_SLOTS });
    }

    const arcGroup = new THREE.Group();
    globeGroup.add(arcGroup);

    const updateEarthTexture = (
      normKeys: Set<string>,
      selNorm: string,
      phase: TimeOfDayPhase
    ) => {
      const nextTex = createNationDividedEarthTexture(normKeys, selNorm, phase);
      nextTex.anisotropy = maxAniso;
      earthMat.map = nextTex;
      earthMat.needsUpdate = true;
      earthBackMat.map = nextTex;
      earthBackMat.needsUpdate = true;
      currentEarthTexture.dispose();
      currentEarthTexture = nextTex;
    };

    const updateThemePalette = (phase: TimeOfDayPhase) => {
      const pal = GLOBE_CONTOUR_PALETTE[phase] || GLOBE_CONTOUR_PALETTE.morning;
      gratMat.color.setHex(pal.wireframeHex);
      gratMat.opacity = pal.wireframeOpacity;
      orbitMat.color.setHex(pal.orbitHex);
      orbitMat.opacity = pal.orbitOpacity;
      starsMat.color.setHex(pal.starHex);
      starsMat.opacity = pal.starOpacity;
      rimUniforms.uColor.value.set(pal.rimRgb[0], pal.rimRgb[1], pal.rimRgb[2]);
      rimUniforms.uOpacity.value = pal.rimOpacity;
    };

    const rebuildBeacons = () => {
      const mode = viewModeRef.current;
      const nations = nationsRef.current;
      const pts = pointsRef.current;

      // Clear old arcs
      while (arcGroup.children.length > 0) {
        const child = arcGroup.children[0] as THREE.Mesh;
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
        arcGroup.remove(child);
      }

      if (mode === 'nations') {
        pinsMesh.visible = false;
        nationsMesh.visible = true;
        const maxCount = Math.max(1, ...nations.map((n) => n.count));
        const activeCount = Math.min(nations.length, MAX_NATIONS);
        nationsMesh.count = activeCount;

        for (let i = 0; i < activeCount; i++) {
          const n = nations[i];
          latLonToVector3(n.lat, n.lon, 1.003, _vec3);
          _vec3B.copy(_vec3).normalize();
          _quat.setFromUnitVectors(_up, _vec3B);

          const isSel = selectedNormRef.current && n.normKey === selectedNormRef.current;
          const heightScale = (isSel ? 0.08 : 0.045) + (n.count / maxCount) * 0.14;
          const radiusScale = isSel ? 1.45 : 1.0;
          _scaleVec.set(radiusScale, heightScale, radiusScale);
          _mat4.compose(_vec3, _quat, _scaleVec);
          nationsMesh.setMatrixAt(i, _mat4);

          const pal = GLOBE_CONTOUR_PALETTE[phaseRef.current] || GLOBE_CONTOUR_PALETTE.morning;
          _color.setHex(isSel ? pal.selectedBeaconHex : n.colorHex);
          nationsMesh.setColorAt(i, _color);
        }
        nationsMesh.instanceMatrix.needsUpdate = true;
        if (nationsMesh.instanceColor) nationsMesh.instanceColor.needsUpdate = true;
        nationsMesh.computeBoundingSphere();

        // Ping rings on top active nations (or selected nation first)
        const ringTargets: NationSummary[] = [];
        if (selectedNormRef.current) {
          const selN = nations.find((n) => n.normKey === selectedNormRef.current);
          if (selN) ringTargets.push(selN);
        }
        for (const n of nations) {
          if (ringTargets.length >= PING_SLOTS) break;
          if (!ringTargets.includes(n)) ringTargets.push(n);
        }

        for (let i = 0; i < PING_SLOTS; i++) {
          const slot = pingRings[i];
          const t = ringTargets[i];
          if (!t) {
            slot.mesh.visible = false;
            continue;
          }
          slot.mesh.visible = true;
          latLonToVector3(t.lat, t.lon, 1.01, slot.mesh.position);
          _vec3B.copy(slot.mesh.position).normalize();
          slot.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _vec3B);
          slot.mat.color.setHex(t.colorHex);
        }

        // Arcs between top nations
        if (ringTargets.length >= 2) {
          const hub = ringTargets[0];
          const startVec = latLonToVector3(hub.lat, hub.lon, 1.006);
          for (let i = 1; i < Math.min(ringTargets.length, 6); i++) {
            const dest = ringTargets[i];
            const endVec = latLonToVector3(dest.lat, dest.lon, 1.006);
            if (startVec.distanceTo(endVec) < 0.08) continue;
            const mid = startVec.clone().add(endVec).multiplyScalar(0.5);
            const lift = 1.09 + Math.min(0.35, startVec.distanceTo(endVec) * 0.25);
            mid.normalize().multiplyScalar(lift);
            const curve = new THREE.QuadraticBezierCurve3(startVec, mid, endVec);
            const tubeGeo = new THREE.TubeGeometry(curve, 32, 0.0036, 6, false);
            const tubeMat = new THREE.MeshBasicMaterial({
              color: dest.colorHex,
              transparent: true,
              opacity: 0.5,
            });
            arcGroup.add(new THREE.Mesh(tubeGeo, tubeMat));
          }
        }
      } else {
        nationsMesh.visible = false;
        pinsMesh.visible = true;
        const activeCount = Math.min(pts.length, MAX_PINS);
        pinsMesh.count = activeCount;

        for (let i = 0; i < activeCount; i++) {
          const p = pts[i];
          latLonToVector3(p.lat, p.lon, 1.003, _vec3);
          _vec3B.copy(_vec3).normalize();
          _quat.setFromUnitVectors(_up, _vec3B);

          const isSel = selectedIdRef.current === p.business.id;
          const heightScale = isSel ? 0.14 : 0.045 + Math.min(0.065, (p.business.lead_score / 100) * 0.065);
          const radiusScale = isSel ? 1.85 : 1.0;
          _scaleVec.set(radiusScale, heightScale, radiusScale);
          _mat4.compose(_vec3, _quat, _scaleVec);
          pinsMesh.setMatrixAt(i, _mat4);

          const pal = GLOBE_CONTOUR_PALETTE[phaseRef.current] || GLOBE_CONTOUR_PALETTE.morning;
          _color.setHex(isSel ? pal.selectedBeaconHex : p.colorHex);
          pinsMesh.setColorAt(i, _color);
        }
        pinsMesh.instanceMatrix.needsUpdate = true;
        if (pinsMesh.instanceColor) pinsMesh.instanceColor.needsUpdate = true;
        pinsMesh.computeBoundingSphere();

        const pingTargets = pts.slice(0, PING_SLOTS);
        for (let i = 0; i < PING_SLOTS; i++) {
          const slot = pingRings[i];
          const target = pingTargets[i];
          if (!target) {
            slot.mesh.visible = false;
            continue;
          }
          slot.mesh.visible = true;
          latLonToVector3(target.lat, target.lon, 1.009, slot.mesh.position);
          _vec3B.copy(slot.mesh.position).normalize();
          slot.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), _vec3B);
          slot.mat.color.setHex(target.colorHex);
        }
      }
    };

    let focusGoalActive = false;
    const focusGoalPos = new THREE.Vector3();

    const focusLatLon = (lat: number, lon: number) => {
      const dist = camera.position.length() || 2.65;
      latLonToVector3(lat, lon, THREE.MathUtils.clamp(dist, 2.05, 2.7), focusGoalPos);
      focusGoalActive = true;
    };

    const resetView = () => {
      latLonToVector3(38, 9, 2.75, focusGoalPos);
      focusGoalActive = true;
    };

    controls.addEventListener('start', () => {
      focusGoalActive = false;
      controls.autoRotate = false;
    });

    sceneApiRef.current = {
      rebuildBeacons,
      updateEarthTexture,
      updateThemePalette,
      focusLatLon,
      resetView,
    };
    rebuildBeacons();

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointerNdc = new THREE.Vector2();
    let lastMoveCheck = 0;
    let pointerDownPos = { x: 0, y: 0 };

    const updateNdc = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastMoveCheck < 50) return;
      lastMoveCheck = now;

      updateNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(pointerNdc, camera);

      if (viewModeRef.current === 'nations') {
        const hits = raycaster.intersectObject(nationsMesh, false);
        if (hits.length > 0 && typeof hits[0].instanceId === 'number') {
          const nat = nationsRef.current[hits[0].instanceId];
          if (nat) {
            renderer.domElement.style.cursor = 'pointer';
            setHoveredNation(nat);
            setHoveredPoint(null);
            return;
          }
        }
        setHoveredNation((prev) => (prev ? null : prev));
      } else {
        const hits = raycaster.intersectObject(pinsMesh, false);
        if (hits.length > 0 && typeof hits[0].instanceId === 'number') {
          const pt = pointsRef.current[hits[0].instanceId];
          if (pt) {
            renderer.domElement.style.cursor = 'pointer';
            setHoveredPoint(pt);
            setHoveredNation(null);
            return;
          }
        }
        setHoveredPoint((prev) => (prev ? null : prev));
      }
      renderer.domElement.style.cursor = 'grab';
    };

    const onPointerUp = (e: PointerEvent) => {
      const dx = e.clientX - pointerDownPos.x;
      const dy = e.clientY - pointerDownPos.y;
      if (Math.hypot(dx, dy) > 6) return;

      updateNdc(e.clientX, e.clientY);
      raycaster.setFromCamera(pointerNdc, camera);

      if (viewModeRef.current === 'nations') {
        const hits = raycaster.intersectObject(nationsMesh, false);
        if (hits.length > 0 && typeof hits[0].instanceId === 'number') {
          const nat = nationsRef.current[hits[0].instanceId];
          if (nat) {
            onSelectCountryRef.current?.(nat.country);
            onSelectBizRef.current(nat.topBusiness);
            focusLatLon(nat.lat, nat.lon);
          }
        }
      } else {
        const hits = raycaster.intersectObject(pinsMesh, false);
        if (hits.length > 0 && typeof hits[0].instanceId === 'number') {
          const pt = pointsRef.current[hits[0].instanceId];
          if (pt) {
            onSelectCountryRef.current?.(pt.business.country);
            onSelectBizRef.current(pt.business);
            focusLatLon(pt.lat, pt.lon);
          }
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(280, Math.floor(entry.contentRect.width));
        const h = Math.max(320, Math.floor(entry.contentRect.height));
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    resizeObserver.observe(container);

    let frameId = 0;
    let disposed = false;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!sync) {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function tick() {
      if (disposed) return;
      const delta = Math.min(0.1, clock.getDelta());
      const elapsed = clock.getElapsedTime();

      if (focusGoalActive) {
        _targetDir.copy(focusGoalPos).normalize();
        _camGoal.copy(camera.position);
        const curLen = _camGoal.length() || 2.65;
        const nextLen = THREE.MathUtils.damp(curLen, focusGoalPos.length(), 4.5, delta);
        _vec3C.copy(_camGoal).normalize().lerp(_targetDir, 1 - Math.exp(-5 * delta)).normalize();
        camera.position.copy(_vec3C.multiplyScalar(nextLen));
        if (camera.position.distanceTo(focusGoalPos) < 0.04) {
          focusGoalActive = false;
        }
      }

      const speedMult = autopilotRef.current ? 0.9 : 0.55;
      for (const slot of pingRings) {
        if (!slot.mesh.visible) continue;
        const phase = (elapsed * speedMult + slot.phaseOffset) % 1;
        const scale = 0.75 + phase * 3.2;
        slot.mesh.scale.set(scale, scale, 1);
        slot.mat.opacity = Math.max(0, (1 - phase) * 0.85);
      }

      orbitRing.rotation.z += delta * 0.1;

      controls.update();
      renderer.render(scene, camera);

      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    }

    tick();

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      envTarget.dispose();
      currentEarthTexture.dispose();

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          obj.geometry?.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material?.dispose();
          }
        }
      });

      renderer.dispose();
      sceneApiRef.current = null;
    };
  }, []);

  // Rebuild beacons on mode / data / selection / theme changes
  useEffect(() => {
    sceneApiRef.current?.rebuildBeacons();
  }, [viewMode, nationSummaries, globePoints, selectedBusinessId, selectedNormKey, activePhase]);

  // Update contour texture & 3D contour palette when active/selected nation or color theme changes
  useEffect(() => {
    sceneApiRef.current?.updateThemePalette(activePhase);
    sceneApiRef.current?.updateEarthTexture(
      new Set(nationSummaries.map((n) => n.normKey)),
      selectedNormKey,
      activePhase
    );
  }, [activeNationSignature, nationSummaries, selectedNormKey, activePhase]);

  const handleSelectNation = (n: NationSummary) => {
    onSelectCountry?.(n.country);
    onSelectBusinessForTree(n.topBusiness);
    sceneApiRef.current?.focusLatLon(n.lat, n.lon);
  };

  return (
    <div className="surface-card theme-border border rounded-xl overflow-hidden flex flex-col">
      {/* Top Semantic HUD Header */}
      <div className="px-4 py-3 border-b theme-border flex flex-wrap items-center justify-between gap-2 surface-header">
        <div className="flex items-center gap-2.5 min-w-0">
          <Globe2 className="w-4 h-4 theme-accent-text shrink-0" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              Minimappa Mondo 3D · Contorni & Nazioni
            </h3>
            <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
              {selectedCountry
                ? `Nazione selezionata: ${selectedCountry} · Clicca "→" su una nazione per aprire il Database`
                : autopilotActive
                  ? 'Autopilot attivo: i contorni nazionali evidenziati e i ping mostrano i mercati attivi'
                  : 'Clicca un hub nazionale sul globo o sulla barra nazioni in basso'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] shrink-0">
          <div className="inline-flex rounded-lg border theme-border overflow-hidden surface-subtle">
            <button
              type="button"
              onClick={() => setViewMode('nations')}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 transition-colors whitespace-nowrap ${
                viewMode === 'nations'
                  ? 'theme-accent-btn font-medium'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              <Layers className="w-3 h-3" />
              Per Nazioni ({nationSummaries.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('businesses')}
              className={`px-2.5 py-1.5 border-l theme-border transition-colors whitespace-nowrap ${
                viewMode === 'businesses'
                  ? 'theme-accent-btn font-medium'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10'
              }`}
            >
              Singole Aziende ({globePoints.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onSelectCountry?.('');
              sceneApiRef.current?.resetView();
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 surface-input hover:bg-[var(--accent-soft)] theme-border border rounded-lg text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap"
            title="Centra vista mondo e mostra tutte le nazioni"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
        </div>
      </div>

      {/* Uncolored Transparent 3D Canvas Viewport */}
      <div className="relative h-[360px] sm:h-[400px] w-full bg-transparent">
        <div ref={containerRef} className="w-full h-full" />

        {webglUnavailable && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center surface-subtle text-slate-700 dark:text-slate-200">
            <Globe2 className="w-8 h-8 theme-accent-text mb-2" />
            <p className="text-xs max-w-sm">
              Anteprima WebGL non disponibile in questo contesto. Usa la barra nazioni qui sotto per filtrare per Paese.
            </p>
          </div>
        )}

        {/* Top-Right Hover Tooltip: Nation Hub */}
        {hoveredNation && (
          <div className="pointer-events-none absolute top-3 right-3 z-10 max-w-xs surface-card theme-border-strong border rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between gap-3">
              <span className="font-semibold">{hoveredNation.country}</span>
              <span className="font-mono tabular-nums theme-accent-text font-semibold">
                {hoveredNation.count} aziende
              </span>
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-1 font-mono tabular-nums">
              App: {hoveredNation.appCount} · Costi: {hoveredNation.costCount} · Senza sito: {hoveredNation.noSiteCount}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              Score medio: {hoveredNation.avgScore}/100 · Top: {hoveredNation.topBusiness.name}
            </div>
          </div>
        )}

        {/* Top-Right Hover Tooltip: Single Business Pin */}
        {hoveredPoint && (
          <div className="pointer-events-none absolute top-3 right-3 z-10 max-w-xs surface-card theme-border-strong border rounded-lg px-3 py-2 text-xs text-slate-900 dark:text-slate-100">
            <div className="font-semibold truncate">{hoveredPoint.business.name}</div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
              {hoveredPoint.business.city}, {hoveredPoint.business.country} · {hoveredPoint.business.category}
            </div>
            <div className="flex items-center justify-between gap-3 mt-1.5 font-mono tabular-nums text-[11px]">
              <span className="theme-accent-text font-semibold">Score {hoveredPoint.business.lead_score}/100</span>
              <span className="text-slate-700 dark:text-slate-200">
                {hoveredPoint.business.price_min_eur.toLocaleString('it-IT')}–{hoveredPoint.business.price_max_eur.toLocaleString('it-IT')} €
              </span>
            </div>
          </div>
        )}

        {/* Compact Legend Bottom-Left */}
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 surface-card theme-border border rounded-lg px-2.5 py-1 text-[10px] text-slate-700 dark:text-slate-200">
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-cyan-500" /> App/Software
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-500" /> Taglio Costi
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-amber-500" /> Senza Sito
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-sky-500" /> Migliorabili
          </span>
        </div>
      </div>

      {/* Consolidated Bottom Dock: Divided by Nations */}
      <div className="px-4 py-2.5 surface-header border-t theme-border flex flex-wrap items-center gap-1.5 text-xs max-h-24 overflow-y-auto">
        <span className="text-[11px] text-slate-600 dark:text-slate-300 mr-1 inline-flex items-center gap-1 shrink-0">
          <MapPin className="w-3 h-3 theme-accent-text" /> Nazioni ({nationSummaries.length}):
        </span>

        {selectedCountry && (
          <button
            type="button"
            onClick={() => {
              onSelectCountry?.('');
              sceneApiRef.current?.resetView();
            }}
            className="px-2 py-1 text-[11px] theme-accent-soft border rounded-md font-medium shrink-0"
          >
            Tutte le nazioni
          </button>
        )}

        {nationSummaries.length === 0 ? (
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Nessuna nazione ancora rilevata</span>
        ) : (
          nationSummaries.map((item) => {
            const isSel = selectedNormKey && item.normKey === selectedNormKey;
            return (
              <div
                key={item.country}
                className={`inline-flex items-center border rounded-md overflow-hidden shrink-0 transition-colors ${
                  isSel
                    ? 'theme-nav-active theme-border-strong'
                    : 'surface-input theme-border'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSelectNation(item)}
                  className={`px-2 py-1 text-[11px] transition-colors ${
                    isSel
                      ? 'font-semibold'
                      : 'text-slate-800 dark:text-slate-200 hover:bg-black/5 dark:hover:bg-white/10'
                  }`}
                  title={`Centra su ${item.country} (${item.count} aziende, ${item.appCount} app)`}
                >
                  {item.country}{' '}
                  <span className="font-mono tabular-nums theme-accent-text font-semibold">{item.count}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onFilterCountry(item.country)}
                  className="px-1.5 py-1 text-[11px] text-slate-500 dark:text-slate-400 hover:text-white hover:bg-[var(--accent-primary)] border-l theme-border transition-colors"
                  title={`Apri aziende di ${item.country} nel Database`}
                >
                  <ArrowRight className="w-3 h-3" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
