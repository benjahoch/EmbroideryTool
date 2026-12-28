# Embroidery Tool

Open [index.html](index.html) in a current version of Edge, Chrome, or Firefox. The app runs directly from this folder and processes the files on your device.

## Convert an image

1. Choose a JPEG, PNG, or BMP. Use the built-in flower to try the controls.
2. Match the hoop setting to your machine’s usable embroidery field. Set the longest side in millimeters and the maximum number of thread colors. Fill rows default to 0.3 mm spacing. For denser coverage, try 0.25 mm on scrap fabric.
3. Select **Update stitch preview** after changing settings. Use **Source image**, **Stitches**, and **Show jumps** to check the design, dimensions, and thread order.
4. Select **Download PES**. Test the design on scrap fabric with the stabilizer you intend to use.

Transparent pixels are skipped. For images with an opaque border, **Remove light edge background** can remove a light neutral backdrop or a baked-in light checkerboard connected to the edge. Turn it off to stitch the background. The stitch preview uses a darker grid to make pale thread easier to see. Lines and tiny details can disappear during digitizing, especially at small sizes. Flat artwork with separated colors works best.

New designs use the 61 shades in the Embroidery column of Brother’s *Color Thread Conversion Chart* (pp. 20–21). The preview and PES show the selected thread names and spool codes. Screen colors are approximations sampled from the chart. Use the codes to pick physical threads.

**Color overlap** defaults to 0.3 mm. Earlier colors extend slightly under later colors along shared edges to reduce gaps caused by fabric pull. The raster resolution limits the precision of the overlap. Color regions under 1 mm² at the selected design size use a single running line when there’s room for one. The smallest specks are dropped.

## Inspect a design

Select **Inspect PES** and open `GengarPokedoll_4in.PES`. The app reads its embedded stitch commands and thread chart.

| Property | Sample result |
| --- | --- |
| Format | PES v6 (`#PES0060`) |
| File size | 122,830 bytes |
| PEC offset | 80,474 bytes |
| Stitched size | 101.2 × 101.7 mm |
| Needle stitches | 19,943 |
| Color blocks | 4 |
| Color changes | 3 |
| Color order | `#471F89`, `#F2F8FB`, `#E90105`, `#081410` |

## Format and digitizing notes

- PES has a versioned header that points to a PEC block. PEC carries the machine commands as relative movements in tenths of a millimeter, plus a thread index list and thumbnails. PES v6 can also retain an RGB thread chart and stitch objects for embroidery software. The app writes PES v6 with stitch objects, a thread chart, and an embedded PEC block. [libpes PES format](https://github.com/frno7/libpes/wiki/PES-format), [libpes PEC layout](https://github.com/frno7/libpes/wiki/PEC-section), [pyembroidery PES writer](https://github.com/EmbroidePy/pyembroidery/blob/main/pyembroidery/PesWriter.py)
- The converter reduces the image to a selectable number of colors and uses alternating fill rows with staggered needle placements. It joins nearby paths when the connecting stitches can stay within the same thread color’s region, then adjusts the stitching order within each layer to shorten the remaining jumps. **Add fill underlay** stitches a perpendicular base under larger fills to support the top layer. The image-derived fill may need manual digitizing for satin lettering, outline work, or fabric-specific pull compensation. [Ink/Stitch digitizing workflow](https://inkstitch.org/docs/workflow/), [Ink/Stitch fill stitch reference](https://inkstitch.org/docs/stitches/fill-stitch/)
- The supplied PES was decoded successfully. JPEG, PNG, and BMP were each loaded in Edge, exported, and read back as PES. Physical stitch-out and specific machine models remain untested.
