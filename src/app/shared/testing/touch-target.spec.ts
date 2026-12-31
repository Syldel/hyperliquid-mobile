import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  parseTemplate,
  TmplAstElement,
  TmplAstRecursiveVisitor,
  tmplAstVisitAll,
} from '@angular/compiler';

/**
 * ============================================================================
 * 🛑 TOUCH TARGET
 * Garde la taille des boutons : 40 px dessinés, 48 px touchés
 * (docs/conventions.md, « Un bouton se dessine à 40 px et se touche à 48 »).
 *
 * `src/styles.scss` donne ces tailles à tout `ion-button` et à toute `ion-chip`.
 * Ce fichier tient ce que la règle globale ne peut pas tenir seule : un écran
 * qui la défait, un `<button>` natif, un élément rendu cliquable sans être un
 * bouton. Le 2026-12-31, l'app comptait 142 éléments à toucher et 49 seulement
 * suivaient la règle : elle s'appliquait bouton par bouton, et rien ne signalait
 * un oubli.
 *
 * ⚠️ Rien n'est mesuré ici : jsdom ne met rien en page. Un parent en
 * `overflow: hidden`, ou deux boutons trop proches, coupent une zone que ce test
 * croit bonne. Ça se mesure au navigateur, à 360 px.
 * ============================================================================
 */

const TOUCH = 48;
const DRAWN = 40;

/**
 * Où un `ion-button` peut n'être dessiné qu'à 32 px (`compact`) : une rangée de petits choix, ou un geste
 * secondaire dans une ligne serrée. Jamais un bouton qui envoie un ordre.
 */
const COMPACT_ALLOWED: Record<string, string> = {
  'features/secure/open-orders/market-order/close-position.component.html': 'share of the position',
  'features/secure/open-orders/trailing-stop-form/trailing-stop-form.component.html':
    'share of the position, unit, one Replace per stop',
  'features/secure/perp-summary/components/position-item/position-item.component.html':
    'actions of an open card, each opens a sheet to confirm',
  'features/secure/user-fills/user-fills.page.html': '24h and 7d filters',
  'features/secure/strategies/components/rule-tree/rule-tree.component.html':
    'one Add condition per group of the tree',
};

/** Ce qui réagit à un appui sans être un bouton, et pourquoi c'est accepté. */
const CLICKABLE_ALLOWED: Record<string, readonly string[]> = {
  // Modifier et retirer, dans une puce : 24 px de large au moins, pour ne pas prendre la zone d'à côté.
  'features/secure/watchlist/pages/watchlist-detail/watchlist-detail.page.html': [
    'ion-icon.chip-action',
  ],
  // Le nom du groupe double la puce voisine ; la ligne repliée fait 48 px.
  'features/secure/strategies/components/rule-tree/rule-tree.component.html': [
    'span.group-name',
    'div.row.row--link',
  ],
  // Toute la surface du graphique, élargie à 48 px.
  'shared/components/mini-chart/mini-chart.component.html': ['div.mini-chart__overlay'],
};

/** Ceux qui envoient un ordre ou ferment la feuille qui l'envoie : 48 px dessinés, pas seulement touchés. */
const ORDER_BUTTONS: Record<string, string> = {
  'features/secure/open-orders/open-form/order-form.component.scss': '.submit-wrap ion-button',
  'features/secure/open-orders/market-order/market-order-confirm.component.scss':
    '.actions ion-button',
  'features/secure/open-orders/market-order/close-position.component.scss': '.actions ion-button',
  'features/secure/open-orders/trailing-stop-form/trailing-stop-form.component.scss':
    '.actions ion-button',
  'features/secure/open-orders/protective-order-form/protective-order-form.component.scss':
    'ion-footer ion-button',
};

/** Des contrôles qu'Ionic dessine déjà à 48 px ou plus, ou que la règle globale couvre. */
const CONTROLS = new Set([
  'button',
  'ion-button',
  'ion-chip',
  'ion-fab-button',
  'ion-back-button',
  'ion-menu-button',
  'ion-item',
  'ion-item-option',
  'ion-segment-button',
  'ion-card',
]);

interface TouchElement {
  tag: string;
  classes: string[];
  line: number;
  clickable: boolean;
}

interface ScssBlock {
  /** Le chemin des sélecteurs imbriqués, `&` résolu : `.actions ion-button`. */
  selector: string;
  heights: { property: string; px: number }[];
}

class ElementCollector extends TmplAstRecursiveVisitor {
  readonly elements: TouchElement[] = [];

  override visitElement(element: TmplAstElement): void {
    this.elements.push({
      tag: element.name,
      classes: (element.attributes.find((a) => a.name === 'class')?.value ?? '')
        .split(/\s+/)
        .filter(Boolean),
      line: element.sourceSpan.start.line + 1,
      clickable: element.outputs.some((o) => o.name === 'click'),
    });
    super.visitElement(element);
  }
}

function elementsOf(template: string): TouchElement[] {
  const parsed = parseTemplate(template, 'template.html');
  if (parsed.errors?.length) throw new Error(parsed.errors.map((e) => e.msg).join('\n'));
  const collector = new ElementCollector();
  tmplAstVisitAll(collector, parsed.nodes);
  return collector.elements;
}

/** Les blocs d'une feuille SCSS et les hauteurs en pixels qu'ils posent eux-mêmes. */
export function scssBlocks(scss: string): ScssBlock[] {
  const source = scss.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  const done: ScssBlock[] = [];
  const open: ScssBlock[] = [];

  for (const [token] of source.matchAll(/[^{};]*[{};]/g)) {
    const text = token.slice(0, -1).trim().replace(/\s+/g, ' ');
    const height = /^((?:min-|max-)?height): (\d+(?:\.\d+)?)(?:px)?$/.exec(text);
    if (height) open.at(-1)?.heights.push({ property: height[1], px: Number(height[2]) });

    if (token.endsWith('{')) {
      const parent = open.at(-1)?.selector ?? '';
      const selector = text.includes('&') ? text.replaceAll('&', parent) : `${parent} ${text}`;
      open.push({ selector: selector.trim(), heights: [] });
    } else if (token.endsWith('}')) {
      const block = open.pop();
      if (block) done.push(block);
    }
  }
  return done;
}

/** Ce que vise un sélecteur : le dernier élément de chacune de ses branches. */
const targets = (selector: string): string[] =>
  selector.split(',').map(
    (branch) =>
      branch
        .trim()
        .split(/[\s>]+/)
        .at(-1) ?? '',
  );

const names = (target: string, name: string): boolean =>
  new RegExp(`(^|[^\\w-])${name.replace('.', '\\.')}(?![\\w-])`).test(target);

/** Les fautes d'un gabarit et de sa feuille de style, logique pure testée ci-dessous. */
export function touchTargetViolations(template: string, scss: string, file = ''): string[] {
  const violations: string[] = [];
  const blocks = scssBlocks(scss);
  const elements = elementsOf(template);

  for (const { tag, classes, line, clickable } of elements) {
    const at = `${file}:${line}`;

    if (tag === 'button') {
      const tall = blocks.some(
        (block) =>
          targets(block.selector).some((t) => classes.some((c) => names(t, `.${c}`))) &&
          block.heights.some((h) => h.property !== 'max-height' && h.px >= TOUCH),
      );
      if (!tall && !classes.includes('touch-target')) {
        violations.push(
          `${at}: a native <button> needs the "touch-target" class, or its own ${TOUCH}px height`,
        );
      }
    }

    if (tag === 'ion-button' && classes.includes('compact') && !(file in COMPACT_ALLOWED)) {
      violations.push(`${at}: "compact" is not allowed here, see COMPACT_ALLOWED`);
    }

    if (clickable && !CONTROLS.has(tag) && !tag.startsWith('app-')) {
      const name = [tag, ...classes].join('.');
      if (!CLICKABLE_ALLOWED[file]?.includes(name)) {
        violations.push(`${at}: <${name}> is clickable but is not a button`);
      }
    }
  }

  const controls = elements.filter((e) => e.tag === 'ion-button' || e.tag === 'ion-chip');
  const styled = new Set([
    'ion-button',
    'ion-chip',
    ...controls.flatMap((e) => e.classes.map((c) => `.${c}`)),
  ]);
  for (const { selector, heights } of blocks) {
    if (!targets(selector).some((t) => [...styled].some((s) => names(t, s)))) continue;
    for (const { property, px } of heights) {
      if (px < DRAWN) violations.push(`${file}: "${selector}" sets ${property} to ${px}px`);
    }
  }
  return violations;
}

const APP_ROOT = join(__dirname, '..', '..'); // src/app/shared/testing → src/app

function listFiles(dir: string, extension: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return listFiles(full, extension);
    return entry.endsWith(extension) ? [full] : [];
  });
}

const relativePath = (file: string): string => relative(APP_ROOT, file).replace(/\\/g, '/');

function readIfPresent(file: string): string {
  try {
    return readFileSync(file, 'utf-8');
  } catch {
    return '';
  }
}

describe('touchTargetViolations (detection logic)', () => {
  it('accepts a plain ion-button, sized by the global rule', () => {
    expect(touchTargetViolations('<ion-button (click)="a()">Save</ion-button>', '')).toEqual([]);
  });

  it('flags a component that draws its button smaller', () => {
    const scss = '.row { ion-button { margin: 0; height: 28px; } }';
    expect(touchTargetViolations('<ion-button>Save</ion-button>', scss)).toEqual([
      ': ".row ion-button" sets height to 28px',
    ]);
  });

  // `min-height: 0` n'a pas d'unité : c'est ainsi que l'écran de connexion dessinait le sien à 24 px.
  it('flags a button shrunk through its own class', () => {
    const template = '<ion-button class="config">Save</ion-button>';
    expect(touchTargetViolations(template, '.config { min-height: 0; }')).toHaveLength(1);
  });

  it('ignores the height of something else in the same row', () => {
    const scss = '.row { height: 20px; } .row ion-button ion-icon { height: 20px; }';
    expect(touchTargetViolations('<ion-button>Save</ion-button>', scss)).toEqual([]);
  });

  it('flags a native button without a touch area', () => {
    expect(
      touchTargetViolations('<button class="edit">Edit</button>', '.edit { height: 22px; }'),
    ).toHaveLength(1);
  });

  it('accepts a native button that extends its touch area, or is tall enough by itself', () => {
    expect(touchTargetViolations('<button class="edit touch-target">Edit</button>', '')).toEqual(
      [],
    );
    expect(
      touchTargetViolations('<button class="row">Open</button>', '.row { min-height: 48px; }'),
    ).toEqual([]);
  });

  it('flags an icon made clickable on its own', () => {
    expect(touchTargetViolations('<ion-icon name="close" (click)="remove()" />', '')).toHaveLength(
      1,
    );
  });

  it('looks inside control flow blocks', () => {
    const template =
      '@if (a) { @for (x of xs; track x) { <button>Edit</button> } @empty { <button>Add</button> } }';
    expect(touchTargetViolations(template, '')).toHaveLength(2);
  });

  it('flags a compact button outside the documented places', () => {
    expect(touchTargetViolations('<ion-button class="compact">Buy</ion-button>', '')).toHaveLength(
      1,
    );
  });
});

describe('touch-target (repo-wide regression guard)', () => {
  const templates = [
    ...listFiles(APP_ROOT, '.html').map((file) => ({
      file: relativePath(file),
      template: readFileSync(file, 'utf-8'),
      scss: readIfPresent(file.replace(/\.html$/, '.scss')),
    })),
    ...listFiles(APP_ROOT, '.ts')
      .filter((file) => !file.endsWith('.spec.ts'))
      .flatMap((file) => {
        const inline = /\btemplate:\s*`([^`]*)`/.exec(readFileSync(file, 'utf-8'));
        return inline ? [{ file: relativePath(file), template: inline[1], scss: '' }] : [];
      }),
  ];

  it('finds the templates it is supposed to guard', () => {
    expect(templates.length).toBeGreaterThan(50);
  });

  it('keeps every button within reach of a finger', () => {
    expect(templates.flatMap((t) => touchTargetViolations(t.template, t.scss, t.file))).toEqual([]);
  });

  it('keeps the global sizes every button relies on', () => {
    const blocks = scssBlocks(readFileSync(join(APP_ROOT, '..', 'styles.scss'), 'utf-8'));
    const height = (selector: string): number | undefined =>
      blocks.find((b) => b.selector === selector && b.heights.length > 0)?.heights[0].px;

    expect(height('ion-button')).toBe(DRAWN);
    expect(height('ion-chip')).toBe(TOUCH);
    expect(height('.alert-wrapper .alert-button-group .alert-button')).toBe(TOUCH - 20);
    expect(height('ion-toast::part(button)')).toBe(TOUCH);
    expect(readFileSync(join(APP_ROOT, '..', 'styles.scss'), 'utf-8')).toMatch(
      /ion-button,\s*\.touch-target \{[^}]*&::after \{[^}]*inset: min\(0px, \(100% - 48px\) \/ 2\) 0;/,
    );
  });

  it.each(Object.entries(ORDER_BUTTONS))(
    'draws the order buttons of %s at 48px',
    (file, selector) => {
      const block = scssBlocks(readFileSync(join(APP_ROOT, file), 'utf-8')).find(
        (b) => b.selector === selector,
      );
      // Aucune hauteur posée est une faute aussi : le bouton retomberait à 40 px.
      expect(block?.heights.some((h) => h.px >= TOUCH) ?? false).toBe(true);
    },
  );

  // Une exception dont l'objet a disparu laisserait passer le prochain bouton du même fichier.
  it('has no exception left without its button', () => {
    const find = (file: string) =>
      elementsOf(templates.find((t) => t.file === file)?.template ?? '');

    for (const file of Object.keys(COMPACT_ALLOWED)) {
      expect(
        find(file).some((e) => e.classes.includes('compact')),
        file,
      ).toBe(true);
    }
    for (const [file, allowed] of Object.entries(CLICKABLE_ALLOWED)) {
      const present = find(file)
        .filter((e) => e.clickable)
        .map((e) => [e.tag, ...e.classes].join('.'));
      for (const name of allowed) expect(present, file).toContain(name);
    }
  });
});
