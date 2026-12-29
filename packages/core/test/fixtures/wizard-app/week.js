import { html } from './dom.js';

// Each role sees other people.
const DAYS = { admin: ['Monday', 'Tuesday', 'Friday'], viewer: ['Monday', 'Tuesday', 'Friday'] };
const PEOPLE = { admin: ['Ada Fern', 'Bo Oak', 'Cy Elm', 'Di Ash'], viewer: ['Eve Yew', 'Flo Fir'] };

export function week(role) {
  const slot = (person, index) => `<a class="slot" href="/visits/${101 + index}">0${8 + index}:00 ${person}</a>`;
  const day = (name, index) =>
    `<section class="day"><h2>${name}</h2>${PEOPLE[role].slice(index, index + 2).map(slot).join('')}
      <button type="button">Book on ${name}</button></section>`;
  const card = (person, index) =>
    `<div class="card"><h3><a href="/people/${index + 1}">${person}</a></h3>
      ${role === 'admin' && index === 0 ? `<button type="button">Confirm ${person}</button>` : ''}
      <button type="button">Remove ${person}</button></div>`;
  return html(`
    <header><h1>Week</h1><button type="button">Previous</button><button type="button">Next</button></header>
    <div class="week">${DAYS[role].map(day).join('')}</div>
    <div class="cards">${PEOPLE[role].map(card).join('')}</div>`);
}
