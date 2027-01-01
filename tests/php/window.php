<?php
// Run with: php tests/php/window.php    Scribe in a window of its own: the manifest, and the icon in the color of this Nextcloud
declare(strict_types=1);
namespace OCP {
    interface IRequest {}
    interface IL10N { public function t(string $text, $parameters = []): string; public function getLanguageCode(): string; }
    interface IConfig { public function getSystemValueBool(string $key, bool $default = false): bool; }
    class Defaults { public function __construct(public string $color = '#00679e', public string $text = '#ffffff') {} public function getColorPrimary(): string { return $this->color; } public function getTextColorPrimary(): string { return $this->text; } }
}
namespace OCP\AppFramework { class Controller { public function __construct(string $app, \OCP\IRequest $request) {} } class Http { const STATUS_OK = 200; const STATUS_NOT_FOUND = 404; } }
namespace OCP\AppFramework\Http {
    class Response { public array $headers = []; public ?array $cache = null; public int $status = 200; public function addHeader(string $name, string $value): static { $this->headers[$name] = $value; return $this; } public function cacheFor(int $seconds, bool $public = false): static { $this->cache = [$seconds, $public]; return $this; } }
    class JSONResponse extends Response { public function __construct(public array $data = [], int $status = 200) { $this->status = $status; } }
    class DataDisplayResponse extends Response { public function __construct(public string $data = '', int $status = 200, array $headers = []) { $this->status = $status; $this->headers = $headers; } }
}
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class NoAdminRequired {} #[\Attribute] class NoCSRFRequired {} #[\Attribute] class PublicPage {} }
namespace OCA\Scribe\Service { class SpeechService { public static bool $isReady = true; public function isReady(): bool { return self::$isReady; } } }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace {
    use OCA\Scribe\Controller\WindowController;
    use OCA\Scribe\Service\AppIcon;
    require __DIR__ . '/../../lib/Service/AppIcon.php';
    require __DIR__ . '/../../lib/Controller/WindowController.php';
    $failed = 0;
    $check = function (string $what, $expected, $actual) use (&$failed) {
        $ok = $expected === $actual;
        echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ': ' . json_encode($actual), "\n";
        $failed += $ok ? 0 : 1;
    };
    $open = function (string $color = '#00679e', string $text = '#ffffff', bool $isAllowed = true) {
        $defaults = new OCP\Defaults($color, $text);
        $config = new class($isAllowed) implements OCP\IConfig { public function __construct(private bool $is) {} public function getSystemValueBool(string $key, bool $default = false): bool { return $key === 'theming.standalone_window.enabled' ? $this->is : $default; } };
        $l = new class implements OCP\IL10N { public function t(string $text, $parameters = []): string { return "de:$text"; } public function getLanguageCode(): string { return 'de_DE'; } };
        return new WindowController(new class implements OCP\IRequest {}, new AppIcon($defaults), $defaults, $config, $l, new OCA\Scribe\Service\SpeechService());
    };

    $response = $open()->manifest();
    $manifest = $response->data;
    $check('browsers know it as a manifest', true, str_starts_with($response->headers['Content-Type'], 'application/manifest+json'));
    $check('it opens Scribe in a window of its own, under its own name', ['Scribe', 'standalone', './?window=own', './', 'de-DE'], array_map(fn ($key) => $manifest[$key], ['name', 'display', 'start_url', 'scope', 'lang']));
    $check('the shortcuts, in the language of the user', [['de:New meeting', './?window=own#start=meeting'], ['de:New dictation', './?window=own#start=dictation']], array_map(array_values(...), $manifest['shortcuts']));
    // "/", "/cloud" or "/index.php/apps/scribe": only the browser knows where it has got this from
    $addresses = [$manifest['start_url'], $manifest['scope'], ...array_column($manifest['shortcuts'], 'url'), ...array_column($manifest['icons'], 'src')];
    $check('no address says where Nextcloud lies', [], array_values(array_filter($addresses, fn ($address) => preg_match('~^(/|https?:)~', $address) === 1)));
    $check('a window that records is never loaded anew', ['focus-existing', 'auto'], $manifest['launch_handler']['client_mode']);
    $check('without an id it is the start address, so a server in a subfolder is another app', false, isset($manifest['id']));
    $check('no window if the administrators forbid it for all apps', 'browser', $open(isAllowed: false)->manifest()->data['display']);

    $kinds = fn () => array_merge(...array_values($open()->manifest()->data['file_handlers'][0]['accept']));
    $check('sound and subtitles can be opened with Scribe, in the same window', [true, true, './?window=own'], [in_array('.mp3', $kinds(), true), in_array('.srt', $kinds(), true), $manifest['file_handlers'][0]['action']]);
    OCA\Scribe\Service\SpeechService::$isReady = false;
    $check('… no sound if nobody can write its text', ['.vtt', '.srt'], $kinds());

    /** Red, green, blue and how much one sees through (0 to 127) */
    $at = function (string $png, int $x, int $y) { $image = imagecreatefromstring($png); $c = imagecolorsforindex($image, imagecolorat($image, $x, $y)); return [$c['red'], $c['green'], $c['blue'], $c['alpha']]; };
    foreach ($manifest['icons'] as ['src' => $src, 'sizes' => $sizes, 'purpose' => $purpose]) {
        [, $kind, $size] = explode('/', strtok($src, '?'));
        $icon = $open()->icon($kind, (int)$size);
        $info = getimagesizefromstring($icon->data);
        $check("the icon $kind $size is a picture of this size", ["{$info[0]}x{$info[1]}", 'image/png', $purpose], [$sizes, $info['mime'], $kind]);
    }
    $any = $open()->icon('any', 512)->data;
    $maskable = $open()->icon('maskable', 512)->data;
    $check('round corners, and color in the middle of an edge', [127, [0, 103, 158, 0]], [$at($any, 0, 0)[3], $at($any, 256, 4)]);
    $check('one to be cut has color up to the corner', [0, 103, 158, 0], $at($maskable, 0, 0));
    // Within a circle of 80 percent nothing is cut
    $image = imagecreatefromstring($maskable);
    $outside = 0;
    for ($x = 0; $x < 512; $x += 2) for ($y = 0; $y < 512; $y += 2) if (hypot($x - 256, $y - 256) > 0.4 * 512 && (imagecolorat($image, $x, $y) & 0xffffff) !== 0x00679e) $outside++;
    $check('… and the logo stays inside of what nobody cuts', 0, $outside);
    // The pen in the middle of the logo
    $check('the logo is white', [255, 255, 255, 0], $at($any, 256, 180));
    $check('on a light color it is dark', [0, 0, 0, 0], $at($open('#ffee88', '#000000')->icon('any', 512)->data, 256, 180));
    $check('another color, another address', true, $open('#aa0000')->manifest()->data['icons'][0]['src'] !== $manifest['icons'][0]['src']);
    $check('nothing else can be asked for', [404, 404, 404], array_map(fn ($args) => $open()->icon(...$args)->status, [['any', 9999], ['../logo', 512], ['any', 0]]));
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
