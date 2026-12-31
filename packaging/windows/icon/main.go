// Generates the Neverdark Gateway application icon (icon.ico) from the same
// mark the UI uses: an ember "N" on the dark panel colour.
//
// The mark is drawn at every size Windows asks for (16, 24, 32, 48, 64, 128 and
// 256 pixels), so the taskbar, the Start menu and the title bar all get a crisp
// image instead of a downscaled one.
//
// Usage: go run ./packaging/windows/icon <output path>
package main

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
	"os"
)

// Sizes in the ICO, smallest first. 256 is what Windows uses for the large
// icon views and is required by electron-builder.
var sizes = []int{16, 24, 32, 48, 64, 128, 256}

func main() {
	out := "icon.ico"
	if len(os.Args) > 1 {
		out = os.Args[1]
	}

	images := make([][]byte, 0, len(sizes))
	for _, size := range sizes {
		encoded, err := encodePNG(render(size))
		if err != nil {
			fail(err)
		}
		images = append(images, encoded)
	}

	header := make([]byte, 6)
	binary.LittleEndian.PutUint16(header[2:], 1)                  // type: icon
	binary.LittleEndian.PutUint16(header[4:], uint16(len(images))) // image count

	offset := len(header) + 16*len(images)
	entries := make([]byte, 0, 16*len(images))
	payload := make([]byte, 0, 64*1024)
	for index, encoded := range images {
		size := sizes[index]
		entry := make([]byte, 16)
		if size < 256 {
			entry[0] = byte(size) // 0 means 256 pixels wide
			entry[1] = byte(size) // 0 means 256 pixels tall
		}
		binary.LittleEndian.PutUint16(entry[4:], 1)                    // colour planes
		binary.LittleEndian.PutUint16(entry[6:], 32)                   // bits per pixel
		binary.LittleEndian.PutUint32(entry[8:], uint32(len(encoded)))  // bytes in this image
		binary.LittleEndian.PutUint32(entry[12:], uint32(offset))       // where it starts
		entries = append(entries, entry...)
		payload = append(payload, encoded...)
		offset += len(encoded)
	}

	result := append(append(append([]byte{}, header...), entries...), payload...)
	if err := os.WriteFile(out, result, 0o644); err != nil {
		fail(err)
	}
}

// render draws the mark at `size` pixels. Every coordinate is a fraction of the
// canvas, so the same shape works at 16 px and at 256 px.
func render(size int) image.Image {
	img := image.NewRGBA(image.Rect(0, 0, size, size))

	panel := color.RGBA{0x0c, 0x0c, 0x0e, 0xff}
	border := color.RGBA{0x2e, 0x2e, 0x32, 0xff}
	emberTop := color.RGBA{0xff, 0xb0, 0x67, 0xff}
	emberBottom := color.RGBA{0xff, 0x7a, 0x29, 0xff}

	scale := func(fraction float64) float64 { return fraction * float64(size) }
	radius := scale(52.0 / 256.0)
	inRounded := func(x, y int) bool {
		fx, fy := float64(x)+0.5, float64(y)+0.5
		cx := clamp(fx, radius, float64(size)-radius)
		cy := clamp(fy, radius, float64(size)-radius)
		dx, dy := fx-cx, fy-cy
		return dx*dx+dy*dy <= radius*radius
	}

	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			if inRounded(x, y) {
				img.Set(x, y, panel)
			}
		}
	}

	// Hairline border just inside the rounded panel.
	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			if !inRounded(x, y) {
				continue
			}
			if !inRounded(x-1, y) || !inRounded(x+1, y) || !inRounded(x, y-1) || !inRounded(x, y+1) ||
				!inRounded(x-2, y) || !inRounded(x+2, y) || !inRounded(x, y-2) || !inRounded(x, y+2) {
				img.Set(x, y, border)
			}
		}
	}

	// The "N": two vertical strokes and the diagonal that joins them.
	stroke := scale(22.0 / 256.0)
	left := scale(76.0 / 256.0)
	right := scale(158.0 / 256.0)
	top := scale(66.0 / 256.0)
	bottom := scale(190.0 / 256.0)

	height := int(bottom - top)
	for y := 0; y < height; y++ {
		py := int(top) + y
		t := float64(y) / float64(height)
		c := blend(emberTop, emberBottom, t)
		for i := 0; i < int(stroke); i++ {
			img.Set(int(left)+i, py, c)
			img.Set(int(right)+i, py, c)
		}
	}
	// Diagonal from the top of the left stroke to the bottom of the right stroke.
	steps := height
	for s := 0; s <= steps; s++ {
		t := float64(s) / float64(steps)
		py := int(top) + s
		x := int(left+stroke) + int(t*(right-left-stroke))
		c := blend(emberTop, emberBottom, t)
		for i := 0; i < int(stroke); i++ {
			px := x + i - int(stroke)/2
			if px >= 0 && px < size {
				img.Set(px, py, c)
			}
		}
	}

	return img
}

func encodePNG(img image.Image) ([]byte, error) {
	var buffer bytes.Buffer
	if err := png.Encode(&buffer, img); err != nil {
		return nil, err
	}
	return buffer.Bytes(), nil
}

func fail(err error) {
	os.Stderr.WriteString("icon generation failed: " + err.Error() + "\n")
	os.Exit(1)
}

func clamp(v, low, high float64) float64 {
	if v < low {
		return low
	}
	if v > high {
		return high
	}
	return v
}

func blend(a, b color.RGBA, t float64) color.RGBA {
	return color.RGBA{
		R: uint8(float64(a.R) + (float64(b.R)-float64(a.R))*t),
		G: uint8(float64(a.G) + (float64(b.G)-float64(a.G))*t),
		B: uint8(float64(a.B) + (float64(b.B)-float64(a.B))*t),
		A: 0xff,
	}
}
