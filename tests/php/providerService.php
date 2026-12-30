<?php
// Run with: php tests/php/providerService.php    Which speech recognition counts. Without a choice PHP says so, and the browser finds out what works
declare(strict_types=1);
namespace OCP { interface IConfig {} }
namespace OCA\Scribe\AppInfo { class Application { const APP_ID = 'scribe'; } }
namespace {
    require __DIR__ . '/../../lib/Service/ProviderService.php';
    $config = new class implements OCP\IConfig {
        public array $values = [];
        public function getAppValue(string $app, string $key, string $default = ''): string { return $this->values[$key] ?? $default; }
        public function setAppValue(string $app, string $key, string $value): void { $this->values[$key] = $value; }
    };
    $service = new OCA\Scribe\Service\ProviderService($config);
    $failed = 0;
    $check = function (string $what, bool $isRight) use (&$failed): void { echo $isRight ? 'ok   ' : 'FAIL ', $what, "\n"; $failed += (int)!$isRight; };

    $check('nobody has chosen', $service->getProvider() === null);
    foreach (['', 'openai', 'assemblyai'] as $old) {
        $config->values['provider'] = $old;
        $check("“{$old}” is no choice any more", $service->getProvider() === null);
    }
    foreach (['transformers', 'whisperlivekit', 'webspeech'] as $id) {
        $service->setProvider($id);
        $check("a choice stays: $id", $service->getProvider() === $id);
    }
    $isRefused = false;
    try { $service->setProvider('openai'); } catch (InvalidArgumentException) { $isRefused = true; }
    $check('nothing else can be chosen', $isRefused && $service->getProvider() === 'webspeech');
    // The same names in the browser
    preg_match_all("/^    [A-Z]+: '([a-z]+)',$/m", file_get_contents(__DIR__ . '/../../src/utils/engineChoice.js'), $names);
    $known = array_values(array_filter((new ReflectionClass($service))->getConstants(), 'is_string'));
    sort($known); sort($names[1]);
    $check('PHP and JavaScript know the same ones', $known === $names[1]);
    exit($failed ? 1 : 0);
}
