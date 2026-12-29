export const card = {
  template: `
    <button type="button">Give {{ item.name }}</button>
    <button type="button" [title]="item.hint"></button>
  `,
};
