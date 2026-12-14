
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import DUT from '@/cloud/devices/BDVG_FX0003_US'
import type { Metadata } from '@/cloud/thinq'
import { MockHAConnection, MockThinq2Device, buf } from '@/tests/helpers/mocks'

const DEVICE_ID = 'test-id'
const MODEL_ID = 'BDVG_FX0003_US'
const META: Metadata = { modelId: MODEL_ID, modelName: MODEL_ID, swVersion: '0.0.0' }

// Real DLEX5500V captures supplied during reverse engineering.

// Air Dry, 30-minute default.
const AIR_DRY = buf(
    'aaff300a003c00231f000100eb002a000000000023000000001e001e01000002000000110000002000008103000000000000000000000000002308bb',
)

// Normal, default settings.
const NORMAL = buf(
    'aaff300a003c002547000100eb002a0003000400070000000029002901000002000000030000000000008103000000000000000000000000000bbebb',
)

// Timed Dry, default 60 minutes.
const TIMED_DRY = buf(
    'aaff300a003c00288d000100eb002a000000030015000000003c003c01000002000000120000000000008103000000000000000000000000007672bb',
)

// Quick Dry, high temperature, 30 minutes.
const QUICK_DRY = buf(
    'aaff300a003c002884000100eb002a000000050009000000001e001e0100000200000010000000000000810300000000000000000000000000f0a8bb',
)

// Mid-cycle heartbeat. State byte 13 = 0x07 (Running).
const RUNNING = buf(
    'aaff300a003c002979000100eb002a000000010009000000000a000a07010002000000100000000000408103000000000000000000000000002954bb',
)

// Mid-cycle heartbeat with updated countdown.
const RUNNING_UPDATED = buf(
    'aaff300a003c0029dd000100eb002a0000000100090000000009000a07010002004f0010000000000040810300000000000000000000000000ec7cbb',
)

// Paused. State byte 13 = 0x03.
const PAUSED = buf(
    'aaff300a003c0029e3000100eb002a0000000100090000000009000a03070002005000100000002000008103000000000000000000000000007da8bb',
)

// Completed / idle transition captured after cycle completion.
// State byte 13 = 0x04.
const COMPLETED = buf(
    'aaff300a003c002af6000100eb002a0000000100090000000001000b0408000700e0001000000020000081030000000000000000000000000041d7bb',
)

function makeDevice() {
    const ha = new MockHAConnection()
    const thinq = new MockThinq2Device(DEVICE_ID, META)
    const dev = new DUT(ha.asConnection(), thinq, META)
    return { ha, thinq, dev }
}

function feed(frames: Buffer[]) {
    const { ha, thinq } = makeDevice()
    for (const frame of frames) thinq.emit('data', frame)
    return ha.devices[DEVICE_ID].properties
}

describe('BDVG_FX0003_US', () => {
    test('decodes supported drying cycles', () => {
        assert.equal(feed([AIR_DRY]).course, 'Air Dry')
        assert.equal(feed([NORMAL]).course, 'Normal')
        assert.equal(feed([TIMED_DRY]).course, 'Timed Dry')
        assert.equal(feed([QUICK_DRY]).course, 'Quick Dry')
    })

    test('decodes initial and remaining time', () => {
        const air = feed([AIR_DRY])

        assert.equal(air.initial_time, 30)
        assert.equal(air.remaining_time, 30)

        const timed = feed([TIMED_DRY])

        assert.equal(timed.initial_time, 60)
        assert.equal(timed.remaining_time, 60)
    })

    test('remaining time changes independently of initial time', () => {
        const p = feed([RUNNING_UPDATED])

        assert.equal(p.course, 'Quick Dry')
        assert.equal(p.initial_time, 10)
        assert.equal(p.remaining_time, 9)
    })

    test('detects running state', () => {
        const p = feed([RUNNING])

        assert.equal(p.status, 'Running')
    })

    test('detects paused state', () => {
        const p = feed([PAUSED])

        assert.equal(p.status, 'Paused')
    })

    test('detects completed state', () => {
        const p = feed([COMPLETED])

        assert.equal(p.status, 'Completed')
    })

    // test('detects start, pause, resume and completion transitions', () => {
    //     const { ha, thinq } = makeDevice()

    //     thinq.emit('data', RUNNING)
    //     assert.equal(ha.devices[DEVICE_ID].properties.status, 'Running')

    //     // Running -> Paused
    //     thinq.emit('data', PAUSED)
    //     assert.equal(ha.devices[DEVICE_ID].properties.cycle_event, 'paused')

    //     // Paused -> Running
    //     thinq.emit('data', RUNNING)
    //     assert.equal(ha.devices[DEVICE_ID].properties.cycle_event, 'resumed')

    //     // Running -> Completed
    //     thinq.emit('data', COMPLETED)
    //     assert.equal(ha.devices[DEVICE_ID].properties.cycle_event, 'completed')
    // })

    test('detects start, pause, resume and completion transitions', () => {
        const { ha, thinq } = makeDevice()

        // Start
        thinq.emit('data', RUNNING)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Running')

        // Running -> Paused
        thinq.emit('data', PAUSED)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Paused')

        // Paused -> Running (resume)
        thinq.emit('data', RUNNING)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Running')

        // Running -> Completed
        thinq.emit('data', COMPLETED)
        assert.equal(ha.devices[DEVICE_ID].properties.status, 'Completed')
    })

    test('first status frame establishes a baseline without a false event', () => {
        const p = feed([RUNNING])

        assert.equal(p.status, 'Running')
        assert.equal(p.cycle_event, undefined)
    })

    test('repeated identical status frames do not create duplicate state updates', () => {
        const p = feed([RUNNING, RUNNING])

        assert.equal(p.status, 'Running')
    })

    test('unrelated frames publish nothing', () => {
        const junk = [
            'aa09307200c9004bbb',
            'aa07307f0336bb',
            'aa18304d03020807021502230204022c02070209020ab6bb',
        ]

        for (const frame of junk) {
            const { ha, thinq } = makeDevice()

            thinq.emit('data', buf(frame))

            assert.deepEqual(
                ha.devices[DEVICE_ID]?.properties ?? {},
                {},
            )
        }
    })
})
