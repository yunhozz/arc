export function modelDisplayName(id) {
  const segments = id.slice(id.lastIndexOf('/') + 1).replace(/\[[^\]]*\]$/, '').split('-');
  const words = [];
  let previousNumber = false;
  for (const segment of segments) {
    if (!segment || /^\d{8}$/.test(segment)) continue;
    const number = /^\d+$/.test(segment);
    if (number && previousNumber) words[words.length - 1] += '.' + segment;
    else if (segment === 'gpt') words.push('GPT');
    else words.push(segment[0].toUpperCase() + segment.slice(1));
    previousNumber = number;
  }
  return words.join(' ') || id;
}
