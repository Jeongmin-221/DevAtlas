export function add(a: number, b: number): number {
  return a + b;
}

export const mul = (a: number, b: number) => a * b;

export class Calc {
  total = 0;
  plus(n: number) {
    this.total = add(this.total, n);
    return this;
  }
}
