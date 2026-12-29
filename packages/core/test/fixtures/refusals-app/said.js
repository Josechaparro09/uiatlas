(function form(f) {
  const errors = { director: f.director.split(' ').length < 2 && 'Enter the full name' };
  const nameError = f.director.length < 2 && f.director !== '';
  if (f.total > 100 && f.second === f.first) return errors;
  return nameError;
})({ director: '', total: 0, first: '', second: '' });
