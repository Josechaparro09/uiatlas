// A bank of validation rules, as apps write them. Each says what a field takes, as an expression on
// the value "x" (and "v", all the values of the form), and what it says when it does not.
// "sample" is one value that passes; only the bank's own test reads it.

export type Kind = 'text' | 'textarea' | 'number' | 'date' | 'datetext' | 'time' | 'month' | 'tel' | 'email' | 'password' | 'select' | 'checkbox' | 'radio';

export interface Rule {
  key: string;
  kind: Kind;
  en: string;
  es: string;
  check: string;
  saysEn: string;
  saysEs: string;
  sample: string | (() => string);
  options?: string[];
  // A field or a figure that the rule depends on, shown before it.
  with?: { key: string; kind: Kind; en: string; es: string; check: string; sample: string; saysEn: string; saysEs: string; options?: string[] };
  figure?: { en: string; es: string; value: number };
  hint?: string;
  inputMode?: 'numeric' | 'decimal';
  // Met by a person who is told nothing, as a name or a date to come is: only such a rule may say
  // nothing, or no more than that the value is wrong. No one could meet the others so.
  plain?: true;
}

export const HELPERS = `
const DAY = 86400000;
const today = () => { const now = new Date(); return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()); };
const off = (x) => Math.round((Date.parse(x) - today()) / DAY);
const age = (x) => { const born = new Date(x); const now = new Date(today()); let years = now.getUTCFullYear() - born.getUTCFullYear(); if (now.getUTCMonth() < born.getUTCMonth() || (now.getUTCMonth() === born.getUTCMonth() && now.getUTCDate() < born.getUTCDate())) years--; return years; };
const iso = (x) => { const m = /^(\\d\\d)\\/(\\d\\d)\\/(\\d{4})$/.exec(x); return m && +m[2] <= 12 && +m[1] <= 31 ? m[3] + '-' + m[2] + '-' + m[1] : ''; };
const num = (x) => (x === '' || x === undefined ? NaN : Number(x));
`;

export const day = (from: number) => new Date(Date.now() + from * 86_400_000).toISOString().slice(0, 10);
const written = (from: number) => day(from).split('-').reverse().join('/');

type Row = [string, Kind, string, string, string, string, string, string | (() => string), Partial<Rule>?];

const rows: Row[] = [
  // Identity documents and numbers that are written with digits.
  ['doc', 'text', 'Document number', 'Número de documento', '/^\\d{6,11}$/.test(x)', 'Between 6 and 11 digits', 'Entre 6 y 11 dígitos', '1032456781', { inputMode: 'numeric' }],
  ['cedula', 'text', 'ID card number', 'Cédula', '/^[1-9]\\d{7,9}$/.test(x)', 'Enter 8 to 10 digits, not starting with 0', 'Escriba de 8 a 10 dígitos, sin empezar en 0', '1032456781', { inputMode: 'numeric' }],
  ['passport', 'text', 'Passport', 'Pasaporte', '/^[A-Z]{2}\\d{6}$/.test(x)', 'Two capital letters and six digits', 'Dos letras mayúsculas y seis números', 'AB123456'],
  ['nit', 'text', 'Tax ID', 'NIT', '/^\\d{9}-\\d$/.test(x)', 'Format 900123456-7', 'Formato 900123456-7', '900123456-7'],
  ['rut', 'text', 'RUT', 'RUT', '/^\\d{7,8}-[0-9K]$/.test(x)', 'Example: 12345678-K', 'Ejemplo: 12345678-K', '12345678-5'],
  ['ssn', 'text', 'Social security number', 'Número de seguridad social', '/^\\d{3}-\\d{2}-\\d{4}$/.test(x)', 'Use the format 000-00-0000', 'Use el formato 000-00-0000', '123-45-6789'],
  ['dni', 'text', 'DNI', 'DNI', '/^\\d{8}[A-Z]$/.test(x)', 'Eight digits followed by a letter', 'Ocho dígitos seguidos de una letra', '12345678Z'],
  ['curp', 'text', 'CURP', 'CURP', '/^[A-Z]{4}\\d{6}[HM][A-Z]{5}\\d{2}$/.test(x)', 'CURP like GOMC900101HDFRRL09', 'CURP como GOMC900101HDFRRL09', 'GOMC900101HDFRRL09'],
  ['license', 'text', 'License number', 'Número de licencia', '/^LC-\\d{5}$/.test(x)', 'It must start with LC- followed by 5 digits', 'Debe empezar por LC- seguido de 5 dígitos', 'LC-12345'],
  ['studentCode', 'text', 'Student code', 'Código de estudiante', '/^\\d{10}$/.test(x)', 'The code has 10 digits', 'El código tiene 10 dígitos', '2023114050', { inputMode: 'numeric' }],
  ['employeeId', 'text', 'Employee number', 'Número de empleado', '/^E\\d{4}$/.test(x)', 'An E and four digits', 'Una E y cuatro números', 'E1234'],
  ['policy', 'text', 'Policy number', 'Número de póliza', '/^POL-\\d{4}-\\d{3}$/.test(x)', 'Format POL-0000-000', 'Formato POL-0000-000', 'POL-2024-001'],
  // Vehicles.
  ['plate', 'text', 'Plate', 'Placa', '/^[A-Z]{3}\\d{3}$/.test(x)', 'Three letters and three numbers', 'Tres letras y tres números', 'ABC123'],
  ['motoPlate', 'text', 'Motorcycle plate', 'Placa de la moto', '/^[A-Z]{3}\\d{2}[A-Z]$/.test(x)', 'Format AAA00A', 'Formato AAA00A', 'ABC12D'],
  ['vin', 'text', 'VIN', 'Número de chasis (VIN)', '/^[A-HJ-NPR-Z0-9]{17}$/.test(x)', 'The VIN has 17 characters', 'El VIN tiene 17 caracteres', '1HGCM82633A004352'],
  ['odometer', 'number', 'Odometer (km)', 'Kilometraje', 'num(x) >= 1000 && num(x) <= 400000', 'Between 1,000 and 400,000 km', 'Entre 1.000 y 400.000 km', '52000'],
  ['modelYear', 'number', 'Model year', 'Año del modelo', 'num(x) >= 1990 && num(x) <= 2030', 'Year between 1990 and 2030', 'Año entre 1990 y 2030', '2020'],
  ['seats', 'number', 'Seats', 'Puestos', 'Number.isInteger(num(x)) && num(x) >= 2 && num(x) <= 9', 'From 2 to 9 seats', 'De 2 a 9 puestos', '5'],
  // Phones.
  ['phone', 'tel', 'Mobile phone', 'Celular', 'x.replace(/\\D/g, "").length === 10', 'The phone must have 10 digits', 'El teléfono debe tener 10 dígitos', '3001234567'],
  ['mobileCo', 'tel', 'Cell phone', 'Número celular', '/^3\\d{9}$/.test(x)', 'A mobile starts with 3 and has 10 digits', 'El celular empieza por 3 y tiene 10 dígitos', '3001234567'],
  ['intlPhone', 'tel', 'Phone with country code', 'Teléfono con indicativo', '/^\\+\\d{2}\\s?\\d{10}$/.test(x)', 'Include the country code, e.g. +57 3001234567', 'Incluya el indicativo, ej. +57 3001234567', '+57 3001234567'],
  ['landline', 'tel', 'Landline', 'Teléfono fijo', '/^\\d{7}$/.test(x)', 'Seven digits', 'Siete dígitos', '6012345'],
  ['usPhone', 'text', 'Contact phone', 'Teléfono de contacto', '/^\\(\\d{3}\\) \\d{3}-\\d{4}$/.test(x)', 'Use (555) 123-4567', 'Use (555) 123-4567', '(555) 123-4567'],
  ['extension', 'text', 'Extension', 'Extensión', '/^\\d{3,4}$/.test(x)', '3 or 4 digits', '3 o 4 dígitos', '1234', { inputMode: 'numeric' }],
  // Addresses and codes of places.
  ['zip', 'text', 'ZIP code', 'Código postal', '/^\\d{5}$/.test(x)', 'Five digits', 'Cinco dígitos', '11011', { inputMode: 'numeric' }],
  ['postalCo', 'text', 'Postal code', 'Código postal de entrega', '/^\\d{6}$/.test(x)', 'The postal code has 6 digits', 'El código postal tiene 6 dígitos', '110111'],
  ['postalUk', 'text', 'Postcode', 'Postcode', '/^[A-Z]{1,2}\\d[A-Z\\d]? \\d[A-Z]{2}$/.test(x)', 'Example: SW1A 1AA', 'Ejemplo: SW1A 1AA', 'SW1A 1AA'],
  ['postalCa', 'text', 'Canadian postal code', 'Código postal canadiense', '/^[A-Z]\\d[A-Z] \\d[A-Z]\\d$/.test(x)', 'Format A1A 1A1', 'Formato A1A 1A1', 'K1A 0B1'],
  ['address', 'text', 'Address', 'Dirección', '/^(Calle|Carrera|Avenida|Cra|Cl) .*\\d/.test(x)', 'Start with Calle, Carrera or Avenida and include the number', 'Empiece con Calle, Carrera o Avenida e incluya el número', 'Calle 10 # 5-20'],
  ['city', 'text', 'City', 'Ciudad', '/^[A-Za-zÁÉÍÓÚáéíóúñÑ ]{3,}$/.test(x)', 'Only letters, at least 3', 'Solo letras, mínimo 3', 'Bogota'],
  ['apartment', 'text', 'Apartment', 'Apartamento', '/^\\d{3}[A-Z]?$/.test(x)', 'Three digits, optionally a letter', 'Tres dígitos y opcionalmente una letra', '301'],
  // Names and texts.
  ['fullName', 'text', 'Full name', 'Nombre completo', 'x.trim().split(/\\s+/).length > 1', 'Enter first and last name', 'Escriba nombre y apellido', 'Ana Ruiz'],
  ['firstName', 'text', 'First name', 'Nombre', 'x.trim().length >= 2', 'At least 2 characters', 'Mínimo 2 caracteres', 'Ana'],
  ['nickname', 'text', 'Nickname', 'Apodo', '/^[a-z]{4,12}$/.test(x)', 'Lowercase letters only, 4 to 12', 'Solo minúsculas, de 4 a 12 letras', 'anita'],
  ['initials', 'text', 'Initials', 'Iniciales', '/^[A-Z]{2,3}$/.test(x)', '2 or 3 capital letters', '2 o 3 letras mayúsculas', 'AR'],
  ['motive', 'textarea', 'Reason for the request', 'Motivo de la solicitud', 'x.trim().length >= 20', 'Write at least 20 characters', 'Escriba al menos 20 caracteres', 'I need to change my appointment'],
  ['notes', 'textarea', 'Observations', 'Observaciones', 'x.trim().split(/\\s+/).length >= 5', 'At least 5 words', 'Mínimo 5 palabras', 'one two three four five'],
  ['summary', 'textarea', 'Summary', 'Resumen', 'x.length >= 50 && x.length <= 200', 'Between 50 and 200 characters', 'Entre 50 y 200 caracteres', 'a'.repeat(60)],
  ['title', 'text', 'Title', 'Título', 'x.length >= 5 && x.length <= 30', 'From 5 to 30 characters', 'De 5 a 30 caracteres', 'My title'],
  ['headline', 'text', 'Headline', 'Encabezado', 'x.length <= 10 && x.length > 0', 'No more than 10 characters', 'No más de 10 caracteres', 'Hello'],
  // Codes.
  ['coupon', 'text', 'Promo code', 'Código promocional', '/^PROMO\\d{2}$/.test(x)', 'Codes look like PROMO25', 'Los códigos son como PROMO25', 'PROMO25'],
  ['reference', 'text', 'Reference', 'Referencia', '/^REF-\\d{6}$/.test(x)', 'It starts with REF- and six digits', 'Empieza con REF- y seis dígitos', 'REF-000123'],
  ['invoice', 'text', 'Invoice number', 'Número de factura', '/^FV-\\d{1,6}$/.test(x)', 'Must start with "FV-"', 'Debe comenzar con "FV-"', 'FV-100'],
  ['sku', 'text', 'SKU', 'Código del producto (SKU)', '/^[A-Z]{2}-\\d{3}-[A-Z]$/.test(x)', 'Format AB-123-C', 'Formato AB-123-C', 'AB-123-C'],
  ['otp', 'text', 'Verification code', 'Código de verificación', '/^\\d{6}$/.test(x)', 'The code has 6 digits', 'El código tiene 6 dígitos', '123456'],
  ['pin', 'password', 'PIN', 'PIN', '/^\\d{4}$/.test(x)', 'A 4 digit PIN', 'Un PIN de 4 dígitos', '1234'],
  ['serial', 'text', 'Serial number', 'Número de serie', '/^SN\\d{8}$/.test(x)', 'SN followed by 8 digits', 'SN seguido de 8 dígitos', 'SN12345678'],
  ['room', 'text', 'Room', 'Sala', '/^[A-D]-\\d{2}$/.test(x)', 'A letter from A to D, a dash and two digits', 'Una letra de la A a la D, guion y dos dígitos', 'A-01'],
  ['batch', 'text', 'Batch', 'Lote', '/^L\\d{2}[A-Z]{3}$/.test(x)', 'Example L24ABC', 'Ejemplo L24ABC', 'L24ABC'],
  ['hex', 'text', 'Colour', 'Color', '/^#[0-9A-Fa-f]{6}$/.test(x)', 'A hex colour such as #1A2B3C', 'Un color hexadecimal como #1A2B3C', '#1A2B3C'],
  ['ip', 'text', 'IP address', 'Dirección IP', '/^(\\d{1,3}\\.){3}\\d{1,3}$/.test(x)', 'Like 192.168.0.1', 'Como 192.168.0.1', '192.168.0.1'],
  ['domain', 'text', 'Domain', 'Dominio', '/^[a-z0-9-]+\\.(com|co|net|org)$/.test(x)', 'A domain ending in .com, .co, .net or .org', 'Un dominio terminado en .com, .co, .net u .org', 'example.com'],
  ['website', 'text', 'Website', 'Sitio web', '/^https:\\/\\/[^ ]+\\.[a-z]{2,}$/.test(x)', 'Must start with https://', 'Debe empezar por https://', 'https://example.com'],
  ['username', 'text', 'Username', 'Usuario', '/^[a-z]+\\.[a-z]+$/.test(x)', 'Format name.surname', 'Formato nombre.apellido', 'ana.ruiz'],
  ['slug', 'text', 'Short link', 'Enlace corto', '/^[a-z]+(-[a-z]+)+$/.test(x)', 'Lowercase words joined with dashes', 'Palabras en minúscula unidas con guiones', 'my-link'],
  // Mail and passwords.
  ['email', 'email', 'Email', 'Correo electrónico', '/^\\S+@\\S+\\.\\S+$/.test(x)', 'Enter a valid email', 'Escriba un correo válido', 'ana@example.com'],
  ['workEmail', 'email', 'Work email', 'Correo corporativo', '/^[^@ ]+@empresa\\.com$/.test(x)', 'It must end with @empresa.com', 'Debe terminar en @empresa.com', 'ana@empresa.com'],
  ['eduEmail', 'text', 'Institutional email', 'Correo institucional', '/^[^@ ]+@[a-z]+\\.edu\\.co$/.test(x)', 'Use an address ending in .edu.co', 'Use un correo terminado en .edu.co', 'ana@uni.edu.co'],
  ['password', 'password', 'Password', 'Contraseña', '/^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d).{8,}$/.test(x)', 'At least 8 characters with upper case, lower case and a number', 'Mínimo 8 caracteres con mayúscula, minúscula y número', 'Abcdef12'],
  ['strongPassword', 'password', 'New password', 'Nueva contraseña', 'x.length >= 10 && /[A-Z]/.test(x) && /\\d/.test(x) && /[^A-Za-z0-9]/.test(x)', '10 characters or more, one capital, one digit and one symbol', '10 caracteres o más, una mayúscula, un número y un símbolo', 'Abcdefgh1!'],
  ['repeat', 'password', 'Repeat the password', 'Repita la contraseña', 'x === v.secret && x !== ""', 'The passwords do not match', 'Las contraseñas no coinciden', 'Abcdef12', { with: { key: 'secret', saysEn: 'At least 8 characters', saysEs: 'Mínimo 8 caracteres', kind: 'password', en: 'Choose a password', es: 'Elija una contraseña', check: 'x.length >= 8', sample: 'Abcdef12' } }],
  ['confirmEmail', 'text', 'Confirm your email', 'Confirme su correo', 'x === v.mail && x !== ""', 'Must match the email above', 'Debe coincidir con el correo anterior', 'ana@example.com', { with: { key: 'mail', saysEn: 'Enter a valid email', saysEs: 'Escriba un correo válido', kind: 'email', en: 'Your email', es: 'Su correo', check: '/^\\S+@\\S+\\.\\S+$/.test(x)', sample: 'ana@example.com' } }],
  ['confirmAccount', 'text', 'Confirm the account', 'Confirme la cuenta', 'x === v.account && x !== ""', 'The accounts are not the same', 'Las cuentas no son iguales', '123456789', { with: { key: 'account', saysEn: '9 to 12 digits', saysEs: 'De 9 a 12 dígitos', kind: 'text', en: 'Account number', es: 'Número de cuenta', check: '/^\\d{9,12}$/.test(x)', sample: '123456789' } }],
  // Ages and dates.
  ['birth', 'date', 'Date of birth', 'Fecha de nacimiento', 'age(x) >= 18 && age(x) < 100', 'You must be at least 18 years old', 'Debe ser mayor de 18 años', () => day(-30 * 365)],
  ['birth16', 'date', 'Birth date', 'Fecha de nacimiento del alumno', 'age(x) >= 16 && age(x) < 90', 'The minimum age is 16', 'La edad mínima es 16 años', () => day(-20 * 365)],
  ['child', 'date', "Child's birth date", 'Fecha de nacimiento del menor', 'off(x) <= 0 && age(x) < 12', 'The child must be under 12 years old', 'El menor debe tener menos de 12 años', () => day(-5 * 365)],
  ['senior', 'date', 'Date of birth of the holder', 'Nacimiento del titular', 'age(x) >= 60 && age(x) < 120', 'Only for people aged 60 or over', 'Solo para personas de 60 años o más', () => day(-65 * 365)],
  ['birthText', 'datetext', 'Born on', 'Nacido el', 'iso(x) !== "" && age(iso(x)) >= 18 && age(iso(x)) < 100', 'Must be an adult (18 years)', 'Debe ser mayor de edad (18 años)', () => written(-30 * 365), { hint: 'DD/MM/YYYY' }],
  ['hired', 'date', 'Hire date', 'Fecha de ingreso', 'off(x) < 0', 'It must be a past date', 'Debe ser una fecha pasada', () => day(-100)],
  ['issued', 'date', 'Issue date', 'Fecha de expedición', 'off(x) <= 0', 'Cannot be in the future', 'No puede ser una fecha futura', () => day(-100)],
  ['oldPurchase', 'date', 'Purchase date', 'Fecha de compra', 'off(x) <= 0 && off(x) >= -30', 'Purchases from the last 30 days only', 'Solo compras de los últimos 30 días', () => day(-10)],
  ['incident', 'date', 'Date of the incident', 'Fecha del incidente', 'off(x) < 0 && off(x) > -400', 'Choose a date in the past year', 'Elija una fecha del último año', () => day(-100)],
  ['oldTitle', 'date', 'Degree date', 'Fecha de grado', 'off(x) < -365 * 2', 'The degree must be more than 2 years old', 'El título debe tener más de 2 años', () => day(-5 * 365)],
  ['expires', 'date', 'Expiry date', 'Fecha de vencimiento', 'off(x) > 30', 'Must be valid for more than 30 days', 'Debe tener vigencia mayor a 30 días', () => day(90)],
  ['appointment', 'date', 'Appointment date', 'Fecha de la cita', 'off(x) > 0 && off(x) <= 30', 'Choose a day within the next 30 days', 'Elija un día en los próximos 30 días', () => day(7)],
  ['delivery', 'date', 'Delivery date', 'Fecha de entrega', 'off(x) >= 3', 'At least 3 days from today', 'Con al menos 3 días de anticipación', () => day(5)],
  ['travel', 'date', 'Travel date', 'Fecha del viaje', 'off(x) >= 90', 'Bookings open 90 days ahead or later', 'Se reserva con mínimo 90 días de antelación', () => day(120)],
  ['weekday', 'date', 'Visit date', 'Fecha de la visita', 'off(x) > 0 && ![0, 6].includes(new Date(x).getUTCDay())', 'Pick a working day, not a weekend', 'Elija un día hábil, no fin de semana', () => { let at = 3; while ([0, 6].includes(new Date(day(at)).getUTCDay())) at++; return day(at); }],
  ['futureText', 'datetext', 'Valid until', 'Válido hasta', 'iso(x) !== "" && off(iso(x)) > 0', 'The date must be after today', 'La fecha debe ser posterior a hoy', () => written(40), { hint: 'DD/MM/AAAA' }],
  ['returnDate', 'date', 'Return date', 'Fecha de regreso', 'v.depart !== "" && x > v.depart', 'Must be after the departure date', 'Debe ser posterior a la fecha de salida', () => day(20), { with: { key: 'depart', saysEn: 'Must be after today', saysEs: 'Debe ser posterior a hoy', kind: 'date', en: 'Departure date', es: 'Fecha de salida', check: 'off(x) > 0', sample: '' } }],
  ['endDate', 'date', 'End date', 'Fecha final', 'v.begin !== "" && off(x) - off(v.begin) >= 1 && off(x) - off(v.begin) <= 15', 'At most 15 days after the start date', 'Máximo 15 días después de la fecha inicial', () => day(12), { with: { key: 'begin', saysEn: 'Today or later', saysEs: 'Desde hoy en adelante', kind: 'date', en: 'Start date', es: 'Fecha inicial', check: 'off(x) >= 0', sample: '' } }],
  ['cardMonth', 'month', 'Card expiry', 'Vencimiento de la tarjeta', 'x > new Date(today()).toISOString().slice(0, 7)', 'The card has expired', 'La tarjeta está vencida', () => day(400).slice(0, 7)],
  ['payrollMonth', 'month', 'Payroll month', 'Mes de nómina', 'x !== "" && x < new Date(today()).toISOString().slice(0, 7)', 'Choose a month already over', 'Elija un mes ya terminado', () => day(-60).slice(0, 7)],
  // Times.
  ['office', 'time', 'Time', 'Hora', 'x >= "08:00" && x <= "17:00"', 'Between 08:00 and 17:00', 'Entre las 08:00 y las 17:00', '10:30'],
  ['evening', 'time', 'Pick-up time', 'Hora de recogida', 'x >= "18:00" && x <= "22:00"', 'Pick-ups run from 18:00 to 22:00', 'Las recogidas son de 18:00 a 22:00', '19:00'],
  ['early', 'time', 'Sample time', 'Hora de la muestra', 'x >= "06:00" && x < "09:00"', 'Before 09:00 and from 06:00', 'Antes de las 09:00 y desde las 06:00', '07:00'],
  ['closing', 'time', 'Closing time', 'Hora de cierre', 'v.opening !== "" && x > v.opening', 'Must be later than the opening time', 'Debe ser posterior a la hora de apertura', '18:00', { with: { key: 'opening', saysEn: 'Required', saysEs: 'Obligatorio', kind: 'time', en: 'Opening time', es: 'Hora de apertura', check: 'x !== ""', sample: '08:00' } }],
  ['slot', 'text', 'Preferred time', 'Hora preferida', '/^([01]\\d|2[0-3]):(00|30)$/.test(x)', 'Use HH:MM on the hour or half hour', 'Use HH:MM en punto o y media', '14:30'],
  // Numbers.
  ['age', 'number', 'Age', 'Edad', 'num(x) >= 18 && num(x) <= 65', 'Between 18 and 65', 'Entre 18 y 65', '30'],
  ['guests', 'number', 'Guests', 'Acompañantes', 'num(x) >= 1 && num(x) <= 4', 'Maximum 4 guests', 'Máximo 4 acompañantes', '2'],
  ['hours', 'number', 'Hours', 'Horas', 'num(x) >= 20', 'At least 20 hours', 'Mínimo 20 horas', '24'],
  ['boxes', 'number', 'Units', 'Unidades', 'num(x) > 0 && num(x) % 12 === 0', 'Sold in multiples of 12', 'Se vende en múltiplos de 12', '24'],
  ['deposit', 'number', 'Initial payment', 'Abono inicial', 'num(x) >= 100000', 'The minimum is $ 100.000', 'El abono mínimo es $ 100.000', '150000'],
  ['salary', 'number', 'Monthly income', 'Ingresos mensuales', 'num(x) >= 1300000', 'Income must be at least 1,300,000', 'Los ingresos deben ser de al menos $1.300.000', '2000000'],
  ['pettyCash', 'number', 'Amount', 'Monto', 'num(x) > 0 && num(x) <= 50000', 'Cannot exceed 50,000', 'No puede superar 50.000', '20000'],
  ['loan', 'number', 'Amount requested', 'Valor solicitado', 'num(x) >= 500000 && num(x) <= 5000000 && num(x) % 100000 === 0', 'From 500.000 to 5.000.000 in steps of 100.000', 'De 500.000 a 5.000.000 en múltiplos de 100.000', '1000000'],
  ['weight', 'number', 'Weight (kg)', 'Peso (kg)', 'num(x) > 30 && num(x) < 250', 'Weight between 30 and 250 kg', 'Peso entre 30 y 250 kg', '70'],
  ['height', 'text', 'Height (m)', 'Estatura (m)', '/^[12]\\.\\d{2}$/.test(x)', 'In metres with two decimals, like 1.70', 'En metros con dos decimales, como 1.70', '1.70', { inputMode: 'decimal' }],
  ['price', 'text', 'Price', 'Precio', '/^\\d+,\\d{2}$/.test(x)', 'Two decimals separated by a comma', 'Dos decimales separados por coma', '10,50', { inputMode: 'decimal' }],
  ['discount', 'number', 'Discount (%)', 'Descuento (%)', 'num(x) >= 0 && num(x) <= 30 && x !== ""', 'The discount cannot exceed 30%', 'El descuento no puede ser mayor a 30%', '10'],
  ['score', 'number', 'Score', 'Puntaje', 'num(x) >= 0 && num(x) <= 5 && !Number.isInteger(num(x))', 'A grade from 0 to 5 with a decimal', 'Una nota de 0 a 5 con decimal', '3.5'],
  ['temperature', 'number', 'Temperature (°C)', 'Temperatura (°C)', 'num(x) >= 35 && num(x) <= 42', 'Between 35 and 42 degrees', 'Entre 35 y 42 grados', '37'],
  ['stratum', 'number', 'Stratum', 'Estrato', 'Number.isInteger(num(x)) && num(x) >= 1 && num(x) <= 6', 'A number from 1 to 6', 'Un número del 1 al 6', '3'],
  ['semester', 'text', 'Semester', 'Semestre', '/^20\\d\\d-[12]$/.test(x)', 'Like 2025-1', 'Como 2025-1', '2025-1'],
  ['year', 'text', 'Graduation year', 'Año de graduación', 'num(x) >= 1960 && num(x) <= 2025', 'Year between 1960 and 2025', 'Año entre 1960 y 2025', '2015'],
  ['quota', 'number', 'Seats to book', 'Cupos a reservar', 'num(x) >= 1 && num(x) <= 3', 'There are only 3 seats left', 'Solo quedan 3 cupos', '1'],
  ['partial', 'number', 'Amount to pay', 'Valor a pagar', 'num(x) > 0 && num(x) <= 850000', 'It cannot exceed the balance', 'No puede superar el saldo', '50000', { figure: { en: 'Balance', es: 'Saldo', value: 850000 } }],
  ['down', 'number', 'Down payment', 'Cuota inicial', 'num(x) >= 240000 && num(x) <= 2400000', 'At least 10% of the price and no more than the price', 'Mínimo el 10% del precio y máximo el precio', '300000', { figure: { en: 'Plan price', es: 'Precio del plan', value: 2400000 } }],
  ['bigger', 'number', 'Maximum budget', 'Presupuesto máximo', 'num(x) > num(v.floor)', 'Must be greater than the minimum budget', 'Debe ser mayor que el presupuesto mínimo', '900', { with: { key: 'floor', saysEn: 'At least 50', saysEs: 'Mínimo 50', kind: 'number', en: 'Minimum budget', es: 'Presupuesto mínimo', check: 'num(x) >= 50', sample: '100' } }],
  ['smaller', 'number', 'Quantity to return', 'Cantidad a devolver', 'num(x) >= 1 && num(x) <= num(v.bought)', 'Cannot be more than what was bought', 'No puede ser mayor que lo comprado', '1', { with: { key: 'bought', saysEn: 'At least 1', saysEs: 'Mínimo 1', kind: 'number', en: 'Quantity bought', es: 'Cantidad comprada', check: 'num(x) >= 1', sample: '3' } }],
  ['iban', 'text', 'Bank account (IBAN)', 'Cuenta IBAN', '/^[A-Z]{2}\\d{22}$/.test(x)', 'Two letters and 22 digits', 'Dos letras y 22 números', 'ES9121000418450200051332'],
  ['isbn', 'text', 'ISBN', 'ISBN', '/^97[89]-\\d{10}$/.test(x)', 'Like 978-3161484100', 'Como 978-3161484100', '978-3161484100'],
  ['swift', 'text', 'SWIFT code', 'Código SWIFT', '/^[A-Z]{6}[A-Z0-9]{2}$/.test(x)', '8 characters in capitals', '8 caracteres en mayúsculas', 'COLOCOBM'],
  ['lastFour', 'text', 'Last digits of the card', 'Últimos dígitos de la tarjeta', '/^\\d{4}$/.test(x)', 'The last 4 digits', 'Los últimos 4 dígitos', '4242', { inputMode: 'numeric' }],
  ['nights', 'number', 'Nights', 'Noches', 'num(x) >= 2 && num(x) <= 14', 'Stays run from 2 to 14 nights', 'La estadía es de 2 a 14 noches', '3'],
  ['kids', 'number', 'Children', 'Niños', 'x !== "" && Number.isInteger(num(x)) && num(x) >= 0', 'Enter a whole number', 'Escriba un número entero', '0'],
  ['noSpaces', 'text', 'Access key', 'Clave de acceso', '/^\\S{6,}$/.test(x)', 'No spaces, 6 characters minimum', 'Sin espacios, mínimo 6 caracteres', 'abc123'],
  // Choices and consents.
  ['terms', 'checkbox', 'I accept the terms', 'Acepto los términos', 'x === true', 'You must accept the terms', 'Debe aceptar los términos', 'true'],
  ['consent', 'checkbox', 'I authorise the use of my data', 'Autorizo el uso de mis datos', 'x === true', 'Authorisation is required', 'La autorización es obligatoria', 'true'],
  ['signed', 'checkbox', 'The contract is signed', 'El contrato está firmado', 'x === true', 'Confirm that the contract is signed', 'Confirme que el contrato está firmado', 'true'],
  ['branch', 'select', 'Branch', 'Sede', 'x !== "" && x !== "North"', 'That branch has no places, choose another', 'Esa sede no tiene cupo, elija otra', 'Centre', { options: ['North', 'Centre', 'South'] }],
  ['plan', 'select', 'Plan', 'Plan', 'x === "Premium"', 'Only the Premium plan is on sale', 'Solo está disponible el plan Premium', 'Premium', { options: ['Basic', 'Standard', 'Premium'] }],
  ['method', 'select', 'Payment method', 'Medio de pago', 'x !== ""', 'Choose a payment method', 'Elija el medio de pago', 'Cash', { options: ['Cash', 'Card', 'Transfer'] }],
  ['gearbox', 'radio', 'Gearbox', 'Caja', 'x !== ""', 'Choose a gearbox', 'Elija la caja', 'Manual', { options: ['Manual', 'Automatic'] }],
  ['shift', 'radio', 'Shift', 'Jornada', 'x === "Night"', 'Only the night shift is open', 'Solo hay cupo en la jornada Night', 'Night', { options: ['Morning', 'Afternoon', 'Night'] }],
  ['district', 'select', 'District', 'Localidad', 'x !== "" && x.startsWith(v.region)', 'Choose a district of the region', 'Elija una localidad de la región', 'West 1', { with: { key: 'region', saysEn: 'Choose a region', saysEs: 'Elija una región', kind: 'select', en: 'Region', es: 'Región', check: 'x !== ""', sample: 'West', options: ['West', 'East'] } }],
];

const PLAIN = new Set(
  'doc cedula phone fullName firstName motive notes summary title headline email password strongPassword birth birth16 hired issued incident oldPurchase appointment delivery weekday age guests hours kids noSpaces city terms consent signed method gearbox branch plan shift district endDate returnDate office otp studentCode'.split(' '),
);

export const RULES: Rule[] = rows.map(([key, kind, en, es, check, saysEn, saysEs, sample, more]) => ({ key, kind, en, es, check, saysEn, saysEs, sample, ...more, ...(PLAIN.has(key) ? { plain: true as const } : {}) }));
