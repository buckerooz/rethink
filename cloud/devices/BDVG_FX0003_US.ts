
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import AABBDevice from './aabb_device'

// LG DLEX5500V
// ThinQ model ID: BDVG_FX0003_US
//
// Passive reverse-engineering implementation.
// Deliberately does not publish HA discovery or entities.
//
// Observed frame:
// AA FF 30 0A 00 3C 00 FE 4F 00 01 00 EB 00 2A ...
//
// AABBDevice strips the outer AA/length/checksum framing.
// processEnvelopedStatus then extracts the 42-byte record.

const CLASS_BYTE = 0x30
const RECORD_LEN = 42

const COURSE_OFFSET = 5

// Confirmed from physical dial transitions.
const COURSE: Record<number, string> = {
    0x04: 'Bedding',
    0x07: 'Normal',
    0x09: 'Quick Dry',
    0x0a: 'Delicates',
    0x15: 'Timed Dry',
    0x23: 'Air Dry',
    0x2c: 'AI Dry',
}

export default class Device extends AABBDevice {
    constructor(
        HA: Connection,
        thinq: Thinq2Device,
        meta: Metadata,
    ) {
        // Automatically acknowledge applicable AABB frames.
        super(HA, thinq, true)

        // Intentionally no HADevice.config() or setConfig().
        // No Home Assistant entities are created.
    }

    private processStatus = (rec: Buffer) => {
        if (rec.length !== RECORD_LEN) return

        const courseCode = rec[COURSE_OFFSET]

        const decoded = {
            model: 'BDVG_FX0003_US',
            appliance: 'DLEX5500V',
            message: 'EB',
            course: COURSE[courseCode] ?? 'Unknown',
            course_code: `0x${courseCode.toString(16).padStart(2, '0')}`,
            raw_course_code: courseCode,
            raw_record: rec.toString('hex').toUpperCase(),
        }

        this.log('DRYER DECODE:', JSON.stringify(decoded))
    }

    processAABB(buf: Buffer) {
        // Supports enveloped EB single-record status frames
        // and EC two-record status frames.
        this.processEnvelopedStatus(
            buf,
            CLASS_BYTE,
            RECORD_LEN,
            this.processStatus,
        )
    }
}
