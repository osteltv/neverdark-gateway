// Generates the Neverdark Gateway application icon (icon.ico) from the same
// mark the UI uses: an ember "N" on the dark panel colour.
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

const size = 256

func main() {
	out := "icon.ico"
	if len(os.Args) > 1 {
		out = os.Args[1]
	}

	img := image.NewRGBA(image.Rect(0, 0, size, size))

	panel := color.RGBA{0x0c, 0x0c, 0x0e, 0xff}
	border := color.RGBA{0x2e, 0x2e, 0x32, 0xff}
	emberTop := color.RGBA{0xff, 0xb0, 0x67, 0xff}
	emberBottom := color.RGBA{0xff, 0x7a, 0x29, 0xff}

	const radius = 52.0
	inRounded := func(x, y int) bool {
		fx, fy := float64(x)+0.5, float64(y)+0.5
		cx := clamp(fx, radius, size-radius)
		cy := clamp(fy, radius, size-radius)
		dx, dy := fx-cx, fy-cy
		return dx*dx+dy*dy <= radius*radius
	}

	for y := 0; y < size; y++ {
		for x := 0; x < size; x++ {
			if !inRounded(x, y) {
				continue
			}
			img.Set(x, y, panel)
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
	stroke := 22
	left, right := 76, 158
	top, bottom := 66, 190
	for y := top; y < bottom; y++ {
		t := float64(y-top) / float64(bottom-top)
		c := blend(emberTop, emberBottom, t)
		for i := 0; i < stroke; i++ {
			img.Set(left+i, y, c)
			img.Set(right+i, y, c)
		}
	}
	// Diagonal from the top of the left stroke to the bottom of the right stroke.
	steps := bottom - top
	for s := 0; s <= steps; s++ {
		t := float64(s) / float64(steps)
		y := top + s
		x := left + stroke + int(t*float64(right-left-stroke))
		c := blend(emberTop, emberBottom, t)
		for i := 0; i < stroke; i++ {
			px := x + i - stroke/2
			if px >= 0 && px < size {
				img.Set(px, y, c)
			}
		}
	}

	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		fail(err)
	}

	// ICO container with one 256x256 PNG-compressed image.
	header := make([]byte, 6)
	binary.LittleEndian.PutUint16(header[2:], 1) // type: icon
	binary.LittleEndian.PutUint16(header[4:], 1) // image count

	entry := make([]byte, 16)
	entry[0] = 0 // 0 means 256 pixels wide
	entry[1] = 0 // 0 means 256 pixels tall
	entry[2] = 0
	entry[3] = 0
	binary.LittleEndian.PutUint16(entry[4:], 1)  // colour planes
	binary.LittleEndian.PutUint16(entry[6:], 32) // bits per pixel
	binary.LittleEndian.PutUint32(entry[8:], uint32(pngBuf.Len()))
	binary.LittleEndian.PutUint32(entry[12:], uint32(len(header)+len(entry)))

	out2 := append(append(append([]byte{}, header...), entry...), pngBuf.Bytes()...)
	if err := os.WriteFile(out, out2, 0o644); err != nil {
		fail(err)
	}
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
