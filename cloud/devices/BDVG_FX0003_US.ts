
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import AABBDevice from './aabb_device'

// LG DLEX5500V electric dryer
// ThinQ model ID: BDVG_FX0003_US
//
// Passive decoder for long 0xFF-escaped AABB frames.
// 42-byte EB status records.
//
// IMPORTANT:
// No HA discovery configuration is created.
// No entities are published.
// No status/control commands are sent.
//
// Auto-ACK is enabled to maintain normal protocol communication.

const CLASS_BYTE = 0x30
const RECORD_LEN = 42

// Offsets relative to the beginning of the 42-byte record.
const DRY_LEVEL_OFFSET = 1
const COURSE_OFFSET = 5

// Two independent option bytes.
const OPTION_1_OFFSET = 24
const OPTION_2_OFFSET = 25

// Option byte 1
const LOW_STATIC = 0x02
const WRINKLE_CARE = 0x08

// Option byte 2
const STEAM = 0x04
const ENERGY_SAVER = 0x80

// Confirmed course codes from physical dial transitions.
const COURSE: Record<number, string> = {
    0x04: 'Bedding',
    0x07: 'Normal',
    0x09: 'Quick Dry',
    0x0a: 'Delicates',
    0x15: 'Timed Dry',
    0x23: 'Air Dry',
    0x2c: 'AI Dry',
}

// Confirmed Dry Level values.
const DRY_LEVEL: Record<number, string> = {
    0x01: 'Damp',
    0x02: 'Less',
    0x03: 'Normal',
    0x04: 'More',
    0x05: 'Very',
}

export default class Device extends AABBDevice {
    constructor(
        HA: Connection,
        thinq: Thinq2Device,
        meta: Metadata,
    ) {
        super(HA, thinq, true)

        // Intentionally no setConfig().
        // This device remains invisible to Home Assistant.
        void meta
    }

    private processStatus(rec: Buffer) {
        if (rec.length !== RECORD_LEN) return

        const courseCode = rec[COURSE_OFFSET]
        const dryLevelCode = rec[DRY_LEVEL_OFFSET]

        const option1 = rec[OPTION_1_OFFSET]
        const option2 = rec[OPTION_2_OFFSET]

        const decoded = {
            model: 'BDVG_FX0003_US',
            appliance: 'DLEX5500V',

            course: COURSE[courseCode] ?? 'Unknown',
            course_code: `0x${courseCode.toString(16).padStart(2, '0')}`,

            dry_level: DRY_LEVEL[dryLevelCode] ?? 'Unknown',
            dry_level_code: dryLevelCode,

            options: {
                low_static: (option1 & LOW_STATIC) !== 0,
                wrinkle_care: (option1 & WRINKLE_CARE) !== 0,
                steam: (option2 & STEAM) !== 0,
                energy_saver: (option2 & ENERGY_SAVER) !== 0,
            },

            raw_options: {
                byte_24: `0x${option1.toString(16).padStart(2, '0')}`,
                byte_25: `0x${option2.toString(16).padStart(2, '0')}`,
            },

            raw_record: rec.toString('hex').toUpperCase(),
        }

        this.log('DRYER DECODE:', JSON.stringify(decoded))
    }

    processAABB(buf: Buffer) {
        // Decode enveloped EB status records.
        this.processEnvelopedStatus(
            buf,
            CLASS_BYTE,
            RECORD_LEN,
            this.processStatus,
        )

        // DA catalog messages are intentionally not decoded yet.
        // Preserve them for future investigation.
        if (
            buf.length >= 13 &&
            buf[0] === CLASS_BYTE &&
            buf[1] === 0x0a &&
            buf[10] === 0xda
        ) {
            this.log(
                'DRYER CATALOG:',
                buf.toString('hex').toUpperCase(),
            )
        }
    }
}
