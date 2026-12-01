// Auto-formats Uzbekistan phone numbers as: +998 XX XXX XX XX
export function formatUzPhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (!digits.startsWith('998')) {
    if (digits.startsWith('8') && digits.length > 1) {
      digits = '998' + digits.slice(1);
    } else if (digits.length > 0 && !'998'.startsWith(digits)) {
      digits = '998' + digits;
    } else if (digits.length === 0) {
      return '+998 ';
    }
  }
  digits = digits.slice(0, 12);
  const p1 = digits.slice(0, 3);
  const p2 = digits.slice(3, 5);
  const p3 = digits.slice(5, 8);
  const p4 = digits.slice(8, 10);
  const p5 = digits.slice(10, 12);

  let out = '+' + p1;
  if (p2) out += ' ' + p2;
  if (p3) out += ' ' + p3;
  if (p4) out += ' ' + p4;
  if (p5) out += ' ' + p5;
  if (digits.length <= 3) out = '+998 ';
  return out;
}

export function attachPhoneMask(input) {
  if (!input || input.dataset.phoneMasked) return;
  input.dataset.phoneMasked = '1';
  if (!input.value) input.value = '+998 ';

  input.addEventListener('focus', () => {
    if (!input.value.trim()) input.value = '+998 ';
  });

  input.addEventListener('input', () => {
    input.value = formatUzPhone(input.value);
  });
}
