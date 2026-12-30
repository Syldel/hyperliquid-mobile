import { TestBed } from '@angular/core/testing';
import { OrderShareBarComponent } from './order-share-bar.component';

describe('OrderShareBarComponent', () => {
  const render = (orders: { percent: number; conditional: boolean }[], highlighted?: number) => {
    const fixture = TestBed.createComponent(OrderShareBarComponent);
    fixture.componentRef.setInput('orders', orders);
    fixture.componentRef.setInput('tone', 'success');
    if (highlighted !== undefined) fixture.componentRef.setInput('highlighted', highlighted);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  };
  const classes = (bar: HTMLElement) =>
    [...bar.querySelectorAll('.segment')].map((segment) => segment.className);

  it('draws one segment per order, and tells the conditional ones apart', () => {
    const bar = render([
      { percent: 50, conditional: false },
      { percent: 50, conditional: true },
    ]);

    expect(classes(bar)).toEqual(['segment', 'segment segment--conditional']);
    expect(bar.querySelector('.limit')).toBeNull();
  });

  it('marks 100% when the orders go beyond', () => {
    const bar = render([
      { percent: 100, conditional: true },
      { percent: 100, conditional: true },
    ]);

    expect(bar.querySelector<HTMLElement>('.limit')?.style.insetInlineStart).toBe('50%');
  });

  it('dims every order but the highlighted one', () => {
    const orders = [
      { percent: 50, conditional: false },
      { percent: 50, conditional: false },
    ];

    expect(classes(render(orders, 0))).toEqual(['segment', 'segment segment--dimmed']);
    expect(classes(render(orders))).toEqual(['segment', 'segment']);
  });
});
