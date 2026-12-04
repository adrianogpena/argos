import { describe, expect, it } from 'vitest';
import { activeServices, buildNet, minutes, parseCsv, tripStops } from '../../src/transport/metro-gtfs.js';

const files = {
  'stops.txt':
    '﻿stop_id,stop_code,stop_name,stop_desc,stop_lat,stop_lon,zone_id,stop_url\n1,,Praça Exemplo,,41.1,-8.6,Z1,\n2,,"Rua, Beta",,41.2,-8.7,Z1,\n3,,Largo Fim,,41.3,-8.8,Z2,\n',
  'routes.txt':
    'route_id,agency_id,route_short_name,route_long_name,route_desc,route_type,route_url,route_color,route_text_color\nX,,X, - ,,1,,199FDA,FFFFFF\n',
  'trips.txt':
    'route_id,service_id,trip_id,trip_headsign,direction_id,block_id,wheelchair_accessible,shape_id\nX,XU,XU0,Fim,0,,1,S\nX,XU,XU1,Fim,0,,1,S\nX,XU,XU2,Fim,0,,1,S\nX,XS,XS0,Início,1,,1,S\n',
  'stop_times.txt': `${[
    'trip_id,arrival_time,departure_time,stop_id,stop_sequence,stop_headsign,pickup_type,drop_off_type,shape_dist_traveled',
    'XU0,6:00:00,6:00:00,1,0,,,,',
    'XU0,6:10:00,6:10:00,2,1,,,,',
    'XU0,6:15:00,6:15:00,3,2,,,,',
    'XU1,23:50:00,23:50:00,1,0,,,,',
    'XU1,24:01:00,24:01:00,2,1,,,,',
    'XU1,24:06:00,24:06:00,3,2,,,,',
    'XU2,7:00:00,7:00:00,1,0,,,,',
    'XU2,7:12:00,7:12:00,2,1,,,,',
    'XU2,7:17:00,7:17:00,3,2,,,,',
    'XS0,8:05:00,8:05:00,3,1,,,,',
    'XS0,8:00:00,8:00:00,2,0,,,,',
  ].join('\n')}\n`,
  'calendar.txt':
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nXU,1,1,1,1,1,0,0,20260907,20261231\nXS,0,0,0,0,0,1,0,20260907,20261231\n',
  'calendar_dates.txt': 'service_id,date,exception_type\nXS,20261207,1\nXU,20261208,2\nXD,20261208,1\n',
  'feed_info.txt':
    'feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date,feed_version\nMetro,https://x.pt,pt,20260901,20261231,\n',
};

const net = buildNet(files);

describe('metro-gtfs', () => {
  it('CSV: BOM, aspas com vírgula, linhas finais vazias', () => {
    const r = parseCsv(files['stops.txt']);
    expect(r.length).toBe(3);
    expect(r[1]?.stop_name).toBe('Rua, Beta');
    expect(r[0]?.stop_id).toBe('1');
    expect(parseCsv('a,b\r\n1,2\r\n')).toEqual([{ a: '1', b: '2' }]);
  });

  it('minutos: depois da meia-noite passa de 1440; segundos rejeitados', () => {
    expect(minutes('6:01:00')).toBe(361);
    expect(minutes('24:10:00')).toBe(1450);
    expect(() => minutes('6:01:30')).toThrow();
    expect(() => minutes('abc')).toThrow();
  });

  it('padrões e variantes: viagens iguais dividem padrão e deslocamentos', () => {
    expect(net.patterns.length).toBe(2);
    expect(net.trips.length).toBe(4);
    const p = net.patterns.find((x) => x.dir === 0);
    expect(p?.stops).toEqual(['1', '2', '3']);
    expect(p?.variants).toEqual([
      [0, 10, 15],
      [0, 11, 16],
      [0, 12, 17],
    ]);
  });

  it('viagem: horários por parada, inclusive depois da meia-noite; parada ordenada por sequência', () => {
    const late = net.trips.find((x) => x[4] === 'XU1');
    expect(tripStops(net, late as NonNullable<typeof late>)).toEqual([
      ['1', 1430],
      ['2', 1441],
      ['3', 1446],
    ]);
    const back = net.trips.find((x) => x[4] === 'XS0');
    expect(tripStops(net, back as NonNullable<typeof back>)).toEqual([
      ['2', 480],
      ['3', 485],
    ]);
  });

  it('serviços do dia: semana, sábado, exceção que acrescenta e que remove', () => {
    expect([...activeServices(net, '2026-11-26')]).toEqual(['XU']);
    expect([...activeServices(net, '2026-11-28')]).toEqual(['XS']);
    expect([...activeServices(net, '2026-12-07')].sort()).toEqual(['XS', 'XU']);
    expect([...activeServices(net, '2026-12-08')]).toEqual(['XD']);
    expect([...activeServices(net, '2027-01-04')]).toEqual([]);
  });

  it('feed e paradas', () => {
    expect(net.feed.end).toBe('20261231');
    expect(net.stops['2']).toEqual(['Rua, Beta', 41.2, -8.7, 'Z1']);
  });

  it('erros: viagem sem horário e serviço sem calendário', () => {
    expect(() => buildNet({ ...files, 'trips.txt': `${files['trips.txt']}X,XU,XU9,Fim,0,,1,S\n` })).toThrow(
      /sem horários/,
    );
    expect(() => buildNet({ ...files, 'trips.txt': files['trips.txt'].replace(',XS,', ',ZZ,') })).toThrow(
      /sem calendário/,
    );
  });
});
