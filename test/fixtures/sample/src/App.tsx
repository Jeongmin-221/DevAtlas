import React from 'react';
import { add, mul, Calc } from './math';
import * as math from './math';

export function Button() {
  return <button>ok</button>;
}

export const Panel = React.memo(() => <section><Button /></section>);

export function App() {
  const c = new Calc();
  c.plus(add(1, 2));
  math.add(3, 4);

  // Dynamic calls: must NOT be linked to `mul`.
  const table: any = { mul };
  table.mul(2, 3);
  const name = 'mul';
  (math as any)[name](2, 3);

  return (
    <div>
      <Button />
      <Panel />
    </div>
  );
}
