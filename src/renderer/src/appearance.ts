export function getAccentForeground(accent: string): '#000000' | '#FFFFFF' {
  const [red, green, blue] = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(accent.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });

  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const contrastOnBlack = (luminance + 0.05) / 0.05;
  const contrastOnWhite = 1.05 / (luminance + 0.05);
  return contrastOnBlack >= contrastOnWhite ? '#000000' : '#FFFFFF';
}
