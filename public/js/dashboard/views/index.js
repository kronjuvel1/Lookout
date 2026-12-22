// Every dashboard page, by its address (#overview, #jobs, ...). Each page has title(d), subtitle(d),
// mount(el) to build it once and update(d) to refresh it with a new snapshot.
import { views as fleet } from './fleet.js';
import { views as overview } from './overview.js';
import { views as alerts } from './alerts.js';
import { views as trends } from './trends.js';
import { views as work } from './work.js';
import { views as reports } from './reports.js';
import { views as ops } from './ops.js';
import { views as health } from './health.js';

export const VIEWS = {
  ...fleet,
  ...overview,
  ...alerts,
  ...trends,
  ...work,
  ...reports,
  ...ops,
  ...health,
};
