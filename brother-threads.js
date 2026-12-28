globalThis.BrotherThreads = (() => {
  'use strict';

  // Brother Color Thread Conversion Chart, pp. 20–21, Embroidery column.
  // RGB values are sampled from the swatches. The last field is the named PEC equivalent.
  const chart = [
    ['900', 'Black', '23211d', 20],
    ['001', 'White', 'f1f0ef', 29],
    ['800', 'Red', 'cc3635', 5],
    ['085', 'Pink', 'e88d9f', 43],
    ['086', 'Deep Rose', 'd45963', 25],
    ['124', 'Flesh Pink', 'f2c8b6', 57],
    ['107', 'Dark Fuchsia', 'b0364a', 51],
    ['030', 'Vermilion', 'de5046', 28],
    ['807', 'Carmine', 'bf3746', 48],
    ['869', 'Royal Purple', '753248', 22],
    ['620', 'Magenta', '894c79', 7],
    ['079', 'Salmon Pink', 'e8a194', 27],
    ['333', 'Amber Red', '99675d', 49],
    ['202', 'Lemon Yellow', 'f5ed81', 60],
    ['205', 'Yellow', 'fbc72c', 13],
    ['206', 'Harvest Gold', 'f3b534', 58],
    ['208', 'Orange', 'f1932e', 62],
    ['126', 'Pumpkin', 'e57b45', 33],
    ['209', 'Tangerine', 'ec742f', 52],
    ['010', 'Cream Brown', 'f8e7b3', 18],
    ['812', 'Cream Yellow', 'f5ca72', 34],
    ['348', 'Khaki', 'c8a16a', 35],
    ['214', 'Deep Gold', 'dd8d43', 11],
    ['328', 'Brass', 'b99460', 15],
    ['307', 'Linen', 'f4e0c5', null],
    ['058', 'Dark Brown', '4f3c35', 24],
    ['337', 'Reddish Brown', 'd58353', 6],
    ['339', 'Clay Brown', 'b4603e', 36],
    ['843', 'Beige', 'dac4ac', 47],
    ['399', 'Warm Gray', 'd6c8b0', 40],
    ['330', 'Russet Brown', '8e7c4a', 17],
    ['323', 'Light Brown', '927054', 26],
    ['542', 'Seacrest', '9ebaa5', 31],
    ['502', 'Mint Green', '88b18b', 10],
    ['509', 'Leaf Green', '3d9a50', 37],
    ['519', 'Olive Green', '485642', 50],
    ['517', 'Dark Olive', '5a6d49', 41],
    ['534', 'Teal Green', '2c5d5f', 3],
    ['507', 'Emerald Green', '2f5c41', 54],
    ['808', 'Deep Green', '294f34', 44],
    ['027', 'Fresh Green', 'c7ba80', 61],
    ['513', 'Lime Green', '7a9a4d', 14],
    ['515', 'Moss Green', '4e723f', 56],
    ['405', 'Blue', '395287', 2],
    ['406', 'Ultra Marine', '3f4e85', 21],
    ['017', 'Light Blue', '93b7d2', 53],
    ['019', 'Sky Blue', '4e77a4', 32],
    ['420', 'Electric Blue', '2b5884', 59],
    ['415', 'Peacock Blue', '4b696d', 38],
    ['007', 'Prussian Blue', '3e396b', 1],
    ['070', 'Cornflower Blue', '6c73a5', 4],
    ['810', 'Light Lilac', 'ebabbf', 8],
    ['612', 'Lilac', 'ae6b99', 9],
    ['613', 'Violet', '98568b', 30],
    ['614', 'Purple', '964485', 55],
    ['804', 'Lavender', 'aea9c6', 45],
    ['607', 'Wisteria Violet', '7974a0', 46],
    ['704', 'Pewter', '7a7684', 19],
    ['707', 'Dark Gray', '45434a', 23],
    ['005', 'Silver', 'a89f9c', 16],
    ['817', 'Gray', '89877f', 39]
  ].map(([code, name, hex, pecIndex]) => ({
    code, name, brand: 'Brother', chart: 'Embroidery', pecIndex,
    rgb: hex.match(/../g).map(channel => parseInt(channel, 16))
  }));

  function oklab(rgb) {
    const [r, g, b] = rgb.map(channel => {
      const s = channel / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s
    ];
  }

  const coordinates = chart.map(thread => oklab(thread.rgb));

  function match(colors) {
    const candidates = [];
    colors.forEach((rgb, color) => {
      const [l, a, b] = oklab(rgb);
      // Give subtle tints more weight so a near-neutral swatch doesn't wash them out.
      const tintWeight = 2 + 8 * Math.max(0, 1 - Math.hypot(a, b) / 0.16);
      coordinates.forEach(([tl, ta, tb], thread) => {
        const distance = (l - tl) ** 2 + tintWeight * ((a - ta) ** 2 + (b - tb) ** 2);
        candidates.push({ color, thread, distance });
      });
    });
    candidates.sort((a, b) => a.distance - b.distance);
    // Give each stitch color a distinct spool so adjacent shades remain distinguishable.
    const result = new Array(colors.length);
    const used = new Set();
    for (const { color, thread } of candidates) {
      if (result[color] || used.has(thread)) continue;
      const entry = chart[thread];
      result[color] = { ...entry, rgb: [...entry.rgb] };
      used.add(thread);
    }
    return result;
  }

  return { match };
})();
