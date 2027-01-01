<?php
declare(strict_types=1);
namespace OCA\Scribe\Service;

use OCP\Defaults;

/**
 * The icon of Scribe as an app of its own, in the color of this Nextcloud. The one of the theming app needs Imagick, and without it
 * people would get the logo of Nextcloud. GD is there on every server.
 */
class AppIcon {
    public const ANY = 'any';
    /** For systems that cut icons into a circle or another shape: colored up to the edge, and the logo within the part nobody cuts */
    public const MASKABLE = 'maskable';
    public const SIZES = [192, 512];
    /** Drawn this large and then made smaller, so that the corners are smooth */
    private const DRAWN = 1024;
    private const SHARE = [self::ANY => 0.62, self::MASKABLE => 0.5];
    private const CORNER = 0.22;

    public function __construct(private Defaults $defaults) {}

    /** What the icon looks like: with another color it needs another address, otherwise browsers keep the old one */
    public function version(): string {
        return substr(hash('sha256', $this->defaults->getColorPrimary() . $this->defaults->getTextColorPrimary()), 0, 8);
    }

    /** @return string|null PNG, null if there is no such icon */
    public function draw(string $kind, int $size): ?string {
        if (!isset(self::SHARE[$kind]) || !in_array($size, self::SIZES, true)) {
            return null;
        }
        $logo = imagecreatefrompng(__DIR__ . '/../../img/logo.png');
        $drawn = $this->canvas(self::DRAWN);
        $color = $this->color($drawn, $this->defaults->getColorPrimary());
        if ($kind === self::MASKABLE) {
            imagefill($drawn, 0, 0, $color);
        } else {
            $this->fillRounded($drawn, $color);
        }
        // The logo is white. On a light color it has to be dark, as everywhere in Nextcloud.
        if (strtolower($this->defaults->getTextColorPrimary()) === '#000000') {
            imagefilter($logo, IMG_FILTER_NEGATE);
        }
        imagealphablending($drawn, true);
        $side = (int)(self::DRAWN * self::SHARE[$kind]);
        $margin = intdiv(self::DRAWN - $side, 2);
        imagecopyresampled($drawn, $logo, $margin, $margin, 0, 0, $side, $side, imagesx($logo), imagesy($logo));
        $icon = $this->canvas($size);
        imagecopyresampled($icon, $drawn, 0, 0, 0, 0, $size, $size, self::DRAWN, self::DRAWN);
        ob_start();
        imagepng($icon);
        return (string)ob_get_clean();
    }

    private function canvas(int $side): \GdImage {
        $image = imagecreatetruecolor($side, $side);
        imagealphablending($image, false);
        imagesavealpha($image, true);
        imagefill($image, 0, 0, (int)imagecolorallocatealpha($image, 0, 0, 0, 127));
        return $image;
    }

    private function color(\GdImage $image, string $hex): int {
        [$red, $green, $blue] = sscanf($hex, '#%02x%02x%02x') ?? [0, 0, 0];
        return (int)imagecolorallocate($image, (int)$red, (int)$green, (int)$blue);
    }

    private function fillRounded(\GdImage $image, int $color): void {
        $last = self::DRAWN - 1;
        $radius = (int)(self::DRAWN * self::CORNER);
        imagefilledrectangle($image, $radius, 0, $last - $radius, $last, $color);
        imagefilledrectangle($image, 0, $radius, $last, $last - $radius, $color);
        foreach ([$radius, $last - $radius] as $x) {
            foreach ([$radius, $last - $radius] as $y) {
                imagefilledellipse($image, $x, $y, 2 * $radius, 2 * $radius, $color);
            }
        }
    }
}
