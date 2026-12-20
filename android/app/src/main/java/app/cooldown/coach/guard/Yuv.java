package app.cooldown.coach.guard;

/**
 * Camera YUV 4:2:0 to packed RGB, full-range BT.601 as camera frames use. Plain Java, so it is checked on a computer
 * (ml/tests/GuardTest.java). Each 2 x 2 block of pixels shares one colour sample, so the colour maths runs once per
 * block rather than once per pixel.
 */
public final class Yuv {
    private Yuv() {
    }

    /**
     * Converts one frame into out (w * h * 3 bytes) and returns the mean brightness, 0 to 255. The Y plane has a
     * pixel stride of 1, as YUV_420_888 guarantees; uvPix is the U and V planes' pixel stride (1 or 2).
     */
    public static double toRgb(byte[] ya, int yRow, byte[] ua, byte[] va, int uLen, int vLen, int uvRow, int uvPix,
                               int w, int h, byte[] out) {
        long sum = 0;
        int rowBytes = w * 3;
        for (int y = 0; y < h; y += 2) {
            boolean second = y + 1 < h;
            int yo0 = y * yRow, yo1 = yo0 + yRow;
            int o0 = y * rowBytes, o1 = o0 + rowBytes;
            int uvo = (y >> 1) * uvRow;
            for (int x = 0; x < w; x += 2) {
                int ci = uvo + (x >> 1) * uvPix;
                int u = (ci < uLen ? ua[ci] & 0xff : 128) - 128;
                int v = (ci < vLen ? va[ci] & 0xff : 128) - 128;
                int rd = (91881 * v) >> 16;
                int gd = (22554 * u + 46802 * v) >> 16;
                int bd = (116130 * u) >> 16;
                boolean pair = x + 1 < w;
                int l = ya[yo0 + x] & 0xff;
                sum += l;
                o0 = put(out, o0, l + rd, l - gd, l + bd);
                if (pair) {
                    l = ya[yo0 + x + 1] & 0xff;
                    sum += l;
                    o0 = put(out, o0, l + rd, l - gd, l + bd);
                }
                if (second) {
                    l = ya[yo1 + x] & 0xff;
                    sum += l;
                    o1 = put(out, o1, l + rd, l - gd, l + bd);
                    if (pair) {
                        l = ya[yo1 + x + 1] & 0xff;
                        sum += l;
                        o1 = put(out, o1, l + rd, l - gd, l + bd);
                    }
                }
            }
        }
        return sum / (double) (w * h);
    }

    private static int put(byte[] out, int o, int r, int g, int b) {
        out[o] = (byte) (r < 0 ? 0 : Math.min(r, 255));
        out[o + 1] = (byte) (g < 0 ? 0 : Math.min(g, 255));
        out[o + 2] = (byte) (b < 0 ? 0 : Math.min(b, 255));
        return o + 3;
    }
}
