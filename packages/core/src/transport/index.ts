export * from './bus-core.js';
export { default as Core } from './bus-core.js';
export * from './bus-net.js';
export * from './home-bus.js';
// buildNet existe no Metro e na UNIR: no índice ganham nomes distintos.
export {
  activeServices,
  buildNet as buildMetroNet,
  type CsvRow,
  type GtfsFiles,
  type MetroNet,
  type MetroPattern,
  type MetroRoute,
  type MetroService,
  type MetroStop,
  type MetroTrip,
  minutes,
  parseCsv,
  tripStops,
} from './metro-gtfs.js';
export * from './metro-net.js';
export {
  buildNet as buildUnirNet,
  GROUP_M,
  LONGER_PAD,
  LONGER_RATIO,
  type LoopDay,
  type LoopRow,
  loopDepartures,
  MAX_LAYOVER,
  MAX_RIDE,
  type MultiDay,
  type MultiOptions,
  type MultiRow,
  multiDepartures,
  type NetRecord,
  netFromRecords,
  netRecords,
  type PlaceArrival,
  type Route,
  sisters,
  type UnirNet,
  type UnirNetLine,
  type UnirStopData,
  type UnirTripSpan,
} from './unir-net.js';
export * from './unir-stops.js';
