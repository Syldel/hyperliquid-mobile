import { TestBed } from '@angular/core/testing';
import type { IChartApi } from 'lightweight-charts';
import { EquityCurveComponent } from './equity-curve.component';

/**
 * lightweight-charts est la vraie : seule la surface de peinture est remplacée. La courbe ne se défile pas
 * et n'a pas de légende de période : ce qu'elle ne montre pas ne se voit nulle part.
 */
describe('EquityCurveComponent', () => {
  let frames: FrameRequestCallback[];

  beforeEach(() => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (draw: FrameRequestCallback) => frames.push(draw));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = () => {};
        disconnect = () => {};
      },
    );
    // Un écran de téléphone de 360 px, marges déduites.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(328);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
      this: HTMLCanvasElement,
    ) {
      const known: Record<string | symbol, unknown> = {
        canvas: this,
        measureText: () => ({ width: 40 }),
      };
      return new Proxy(known, {
        get: (target, key) => (key in target ? target[key] : () => {}),
      }) as never;
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Mesuré le 2026-12-31 : 548 points sur 4 978, soit 6 jours d'un backtest de 52.
  it('shows the whole period, even with as many candles as Hyperliquid serves', () => {
    const count = 5000;
    const points = Array.from({ length: count }, (_, i) => ({ time: i * 900_000, value: i }));
    const fixture = TestBed.createComponent(EquityCurveComponent);
    fixture.componentRef.setInput('lines', [
      { id: 'total', color: '#4dd0e1', emphasis: true, points },
    ]);
    fixture.detectChanges();
    while (frames.length > 0) frames.shift()!(0);

    const { chart } = fixture.componentInstance as unknown as { chart: IChartApi };
    const shown = chart.timeScale().getVisibleLogicalRange()!;

    expect(shown.from).toBeLessThanOrEqual(0);
    expect(shown.to).toBeGreaterThanOrEqual(count - 1);
    fixture.destroy();
  });
});
