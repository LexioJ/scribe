/**
 * Whether this computer is strong enough for the better recognition (BETTER_MODEL). No browser tells that, nor how busy the
 * graphics card is, and Brave gives false numbers on purpose. So only measured time counts: first a short calculation, before
 * anybody loads 376 MB, then the recognizer itself with the sound of an invented voice.
 */
import { isFirefox } from './browserPack.js'
import { warn } from './logger.js'
import { createBetterRecognizer, PREPARE_MS } from './recognizers.js'

const PRECISION = 'shader-f16'
const MIN_BUFFER_BYTES = 128 * 2 ** 20
const SOFTWARE = /swiftshader|llvmpipe|lavapipe|software|basic render|warp/i
/**
 * Billions of steps per second. An M1 Pro has 390 to 580 and needs 1.2 s for a window, 7 s would be too long. So this only turns
 * away what is hopeless; the trial with the recognizer decides.
 */
const MIN_SPEED = 40
const CALCULATE_MS = 1200
const SIZE = 768 // of the matrices, as in the recognizer

/** The program of the recognizer waits for the graphics card in this way (JSPI): Chrome and its relatives from 137 on, Firefox from 153 on */
const canWait = () => typeof WebAssembly === 'object' && 'Suspending' in WebAssembly

/** @returns {Promise<GPUAdapter|null>} a real graphics card that can do it */
async function findCard() {
    // Firefox could do it by now, but nobody has tried the recognizer there. Take this away once somebody has.
    if (!canWait() || isFirefox()) return null
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }).catch(() => null)
    if (!adapter) return null
    const info = adapter.info ?? {}
    const isSoftware = info.isFallbackAdapter || adapter.isFallbackAdapter || SOFTWARE.test(`${info.vendor} ${info.architecture} ${info.description}`)
    return !isSoftware && adapter.features.has(PRECISION) && adapter.limits.maxStorageBufferBindingSize >= MIN_BUFFER_BYTES ? adapter : null
}

/** Without loading or calculating anything */
export const mayWork = async () => Boolean(await findCard())

/** Multiplies matrices, as the recognizer does most of the time. @returns {Promise<boolean>} false: do not load anything */
export async function isWorthTrying() {
    const adapter = await findCard()
    if (!adapter) return false
    let device
    try {
        device = await adapter.requestDevice({ requiredFeatures: [PRECISION] })
        return await calculate(device) >= MIN_SPEED
    } catch {
        return false
    } finally {
        device?.destroy()
    }
}

async function calculate(device) {
    const quarter = SIZE / 4
    const code = `enable f16;
@group(0) @binding(0) var<storage, read> a: array<vec4<f16>>;
@group(0) @binding(1) var<storage, read> b: array<vec4<f16>>;
@group(0) @binding(2) var<storage, read_write> c: array<vec4<f16>>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    var sum = vec4<f16>();
    for (var k = 0u; k < ${quarter}u; k++) {
        let l = a[id.y * ${quarter}u + k];
        let r = k * ${SIZE}u + id.x;
        sum += l.x * b[r] + l.y * b[r + ${quarter}u] + l.z * b[r + ${2 * quarter}u] + l.w * b[r + ${3 * quarter}u];
    }
    c[id.y * ${quarter}u + id.x] = sum;
}`
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }), entryPoint: 'main' } })
    const buffers = [0, 1, 2].map(() => device.createBuffer({ size: SIZE * SIZE * 2, usage: GPUBufferUsage.STORAGE }))
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) })
    async function multiply(times) {
        const encoder = device.createCommandEncoder()
        const pass = encoder.beginComputePass()
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, group)
        for (let i = 0; i < times; i++) pass.dispatchWorkgroups(quarter / 8, SIZE / 8)
        pass.end()
        device.queue.submit([encoder.finish()])
        await device.queue.onSubmittedWorkDone()
    }
    await multiply(1) // prepares the card
    let count = 0
    const begun = performance.now()
    for (; performance.now() - begun < CALCULATE_MS; count += 4) await multiply(4)
    return count * 2 * SIZE ** 3 / (performance.now() - begun) / 1e6
}

/** Half of the time a window may take, so that something is left for a video call beside it */
const FAST_MS = 3500
const TRIES = 3

const HEAR_MS = 20_000
const LATE = Symbol('late')

function limited(work, ms) {
    let timer
    return Promise.race([work, new Promise((resolve) => { timer = setTimeout(resolve, ms, LATE) })]).finally(() => clearTimeout(timer))
}

/**
 * With the files in the browser.
 *
 * @returns {Promise<'fast'|'too-slow'|'failed'>} failed: something went wrong, or it hears nonsense. That says nothing about the
 *   speed, so nobody shall read that the computer is too slow.
 */
export async function tryRecognizer(create = createBetterRecognizer) {
    const recognizer = create('de')
    try {
        const { hearsRight, TRIAL_LANGUAGE, trialSound } = await import('./trialSound.js')
        const sound = await trialSound()
        // The first window prepares the card. Its time counts together with loading, as before a recording.
        const first = await limited(recognizer.start().then(() => recognizer.hear(sound, TRIAL_LANGUAGE)), PREPARE_MS)
        if (first === LATE) return 'too-slow'
        if (!hearsRight(first.chunks)) return 'failed'
        const times = []
        for (let i = 0; i < TRIES; i++) {
            const begun = performance.now()
            const heard = await limited(recognizer.hear(sound, TRIAL_LANGUAGE), HEAR_MS)
            if (heard === LATE) return 'too-slow'
            if (!hearsRight(heard.chunks)) return 'failed'
            times.push(performance.now() - begun)
        }
        return times.sort((one, other) => one - other)[Math.floor(TRIES / 2)] <= FAST_MS ? 'fast' : 'too-slow'
    } catch (err) {
        warn('Better recognition: The trial went wrong', err?.message)
        return 'failed'
    } finally {
        recognizer.dispose()
    }
}
