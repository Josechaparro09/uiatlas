export const App = () => (
  <Routes>
    <Route path="/equipment" element={<List />} />
    <Route path="/equipment/:code" element={<Detail />} />
    <Route path="/shop">
      <Route path=":slug" element={<Item />} />
    </Route>
  </Routes>
);
export const routes = [{ path: '/rentals', children: [{ path: ':rentalId', element: <Rental /> }] }];
export const asset = { path: '/not-a-route' };
