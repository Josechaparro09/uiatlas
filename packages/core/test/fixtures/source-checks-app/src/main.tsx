import { lazy } from 'react';
import { Route } from './kit';

const modules = import.meta.glob('./pages/*.tsx');

export default function Main() {
  return Object.entries(modules).map(([file, load]) => {
    const id = file.slice(8, -4);
    const Page = lazy(load);
    return <Route key={id} path={`/p/${id}`} element={<Page />} />;
  });
}
