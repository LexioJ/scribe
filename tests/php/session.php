<?php
// Run with: php tests/php/session.php    Who is signed in by now, for a page that is still open
declare(strict_types=1);
namespace OCP { interface IRequest {} }
namespace OCP\AppFramework { class Controller { public function __construct(string $app, \OCP\IRequest $request) {} } }
namespace OCP\AppFramework\Http { class JSONResponse { public array $headers = []; public function __construct(public array $data) {} public function addHeader(string $name, string $value): static { $this->headers[$name] = $value; return $this; } } }
namespace OCP\AppFramework\Http\Attribute { #[\Attribute] class PublicPage {} #[\Attribute] class NoCSRFRequired {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace {
    require __DIR__ . '/../../lib/Controller/SessionController.php';
    $failed = 0;
    $ask = fn (?string $user) => (new OCA\Scribe\Controller\SessionController(new class implements OCP\IRequest {}, $user))->who();
    foreach (['jörg', 'anna maria', 'anna@example.org', 'Γιώργος', null] as $user) {
        $ok = json_decode(json_encode($ask($user)->data), true) === ['user' => $user] && $ask($user)->headers === ['Cache-Control' => 'no-store'];
        echo $ok ? 'ok   ' : 'FAIL ', $user ?? 'nobody', "\n";
        $failed += $ok ? 0 : 1;
    }
    $attributes = array_map(fn ($a) => $a->getName(), (new ReflectionMethod(OCA\Scribe\Controller\SessionController::class, 'who'))->getAttributes());
    $ok = in_array(OCP\AppFramework\Http\Attribute\PublicPage::class, $attributes, true);
    echo $ok ? 'ok   ' : 'FAIL ', "whoever is not signed in gets an answer and no 401\n";
    $failed += $ok ? 0 : 1;
    echo $failed ? "\n$failed failed\n" : "\nall good\n";
    exit($failed ? 1 : 0);
}
