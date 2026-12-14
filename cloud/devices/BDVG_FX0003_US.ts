
import HADevice from './base'
import { Device as Thinq2Device } from '../thinq2/device'
import { type Connection } from '../homeassistant'
import { type Metadata } from '../thinq'
import { allowExtendedType } from '@/util/casting'
import AABBDevice from './aabb_device'

// LG DLEX5500V - ThinQ model BDVG_FX0003_US
// AABB / ThinQ2 dryer.

const CLASS_BYTE = 0x30
const RECORD_LEN = 42

const COURSE_OFFSET = 5
const REMAINING_TIME_OFFSET = 10
const INITIAL_TIME_OFFSET = 12
const STATE_OFFSET = 13

const COURSE: Record<number, string> = {
    0x04: 'Bedding',
    0x07: 'Normal',
    0x09: 'Quick Dry',
    0x0a: 'Delicates',
    0x15: 'Timed Dry',
    0x23: 'Air Dry',
    0x2c: 'AI Dry',
}

export type OperatingState =
    | 'Off'
    | 'Idle'
    | 'Running'
    | 'Paused'
    | 'Completed'
    | 'Unknown'

export type CycleEvent =
    | 'started'
    | 'resumed'
    | 'paused'
    | 'completed'

const OPERATING_STATE: Record<number, OperatingState> = {
    0x00: 'Off',
    0x01: 'Idle',
    0x03: 'Paused',
    0x04: 'Completed',
    0x07: 'Running',
}

const COURSE_OPTIONS = [...new Set([...Object.values(COURSE), 'Unknown'])]
const STATE_OPTIONS = [...new Set(Object.values(OPERATING_STATE))]

export interface DryerStatus {
    course: string
    courseCode: number
    remainingTime: number
    initialTime: number
    state: OperatingState
    stateCode: number
}

export function decodeStatusRecord(rec: Buffer): DryerStatus {
    if (rec.length !== RECORD_LEN) {
        throw new Error(`Expected ${RECORD_LEN}-byte EB record, got ${rec.length}`)
    }

    const courseCode = rec[COURSE_OFFSET]
    const stateCode = rec[STATE_OFFSET]

    return {
        course: COURSE[courseCode] ?? 'Unknown',
        courseCode,
        remainingTime: rec[REMAINING_TIME_OFFSET],
        initialTime: rec[INITIAL_TIME_OFFSET],
        state: OPERATING_STATE[stateCode] ?? 'Unknown',
        stateCode,
    }
}

export function getCycleEvent(
    previous: OperatingState | undefined,
    current: OperatingState,
): CycleEvent | undefined {
    if (previous === undefined || previous === current) return undefined

    if (current === 'Running') {
        if (previous === 'Paused') return 'resumed'

        if (
            previous === 'Idle' ||
            previous === 'Off' ||
            previous === 'Completed'
        ) {
            return 'started'
        }
    }

    if (previous === 'Running') {
        if (current === 'Paused') return 'paused'
        if (current === 'Completed') return 'completed'
    }

    return undefined
}

export default class Device extends AABBDevice {
    private lastState: OperatingState | undefined
    private lastCourse: string | undefined
    private lastRemainingTime: number | undefined
    private lastInitialTime: number | undefined
    private selectedInitialTime: number | undefined

    constructor(
        HA: Connection,
        thinq: Thinq2Device,
        meta: Metadata,
    ) {
        super(HA, thinq, true)

        this.setConfig(
            allowExtendedType({
                ...HADevice.config(meta, { name: 'LG Dryer' }),
                components: {
                    power: {
                        platform: 'binary_sensor',
                        unique_id: '$deviceid-power',
                        state_topic: '$this/power',
                        name: 'Power',
                        icon: 'mdi:tumble-dryer',
                        device_class: 'running',
                    },
                    status: {
                        platform: 'sensor',
                        unique_id: '$deviceid-status',
                        state_topic: '$this/status',
                        name: 'Status',
                        icon: 'mdi:state-machine',
                        device_class: 'enum',
                        options: STATE_OPTIONS,
                    },
                    course: {
                        platform: 'sensor',
                        unique_id: '$deviceid-course',
                        state_topic: '$this/course',
                        name: 'Course',
                        icon: 'mdi:pin-outline',
                        device_class: 'enum',
                        options: COURSE_OPTIONS,
                    },
                    remaining_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-remaining_time',
                        state_topic: '$this/remaining_time',
                        name: 'Remaining time',
                        icon: 'mdi:timer-outline',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                    },
                    initial_time: {
                        platform: 'sensor',
                        unique_id: '$deviceid-initial_time',
                        state_topic: '$this/initial_time',
                        name: 'Initial time estimate',
                        icon: 'mdi:clock-outline',
                        device_class: 'duration',
                        unit_of_measurement: 'min',
                        entity_category: 'diagnostic',
                    },
                },
            }),
        )

        this.log('DLEX5500V decoder initialized')
    }

    private processStatus = (rec: Buffer) => {
        let status: DryerStatus

        try {
            status = decodeStatusRecord(rec)
        } catch (error) {
            this.log('DRYER: invalid status record:', String(error))
            return
        }

        const {
            course,
            courseCode,
            remainingTime,
            initialTime,
            state,
        } = status

        // Publish Home Assistant state.
        this.publishProperty('power', state === 'Off' ? 'OFF' : 'ON')
        this.publishProperty('status', state)
        this.publishProperty('course', course)
        this.publishProperty('remaining_time', remainingTime)
        this.publishProperty('initial_time', initialTime)

        if (course !== this.lastCourse) {
            this.lastCourse = course
            this.log('DRYER COURSE:', course, `(0x${courseCode.toString(16)})`)
        }

        if (state === 'Idle') {
            this.selectedInitialTime = initialTime
        }

        if (state === 'Idle' && initialTime !== this.lastInitialTime) {
            this.lastInitialTime = initialTime
            this.log('DRYER INITIAL TIME:', initialTime, 'minutes')
        }

        if (remainingTime !== this.lastRemainingTime) {
            this.lastRemainingTime = remainingTime
            this.log('DRYER REMAINING TIME:', remainingTime, 'minutes')
        }

        const previous = this.lastState
        const event = getCycleEvent(previous, state)

        if (event === 'started') {
            this.selectedInitialTime = initialTime
        }

        if (event !== undefined) {
            this.log('DRYER CYCLE EVENT:', event)

            if (event === 'started' || event === 'resumed') {
                this.log('DRYER CYCLE:', course)
                this.log(
                    'DRYER INITIAL RUN TIME:',
                    this.selectedInitialTime ?? initialTime,
                    'minutes',
                )
            }

            if (event === 'paused' || event === 'completed') {
                this.log('DRYER STOPPED RUNNING:', state)
            }
        }

        if (previous === undefined && state === 'Running') {
            this.selectedInitialTime ??= initialTime

            this.log('DRYER RUNNING BASELINE ESTABLISHED')
            this.log('DRYER CYCLE:', course)
            this.log(
                'DRYER INITIAL RUN TIME:',
                this.selectedInitialTime,
                'minutes',
            )
        }

        this.lastState = state
    }

    processAABB(buf: Buffer) {
        const handled = this.processEnvelopedStatus(
            buf,
            CLASS_BYTE,
            RECORD_LEN,
            this.processStatus,
        )

        if (handled) return

        if (
            buf.length >= 13 &&
            buf[0] === CLASS_BYTE &&
            buf[1] === 0x0a &&
            buf[10] === 0x01
        ) {
            this.log('DRYER CONTROL ENVELOPE:', buf.toString('hex').toUpperCase())
            return
        }

        if (
            buf.length >= 13 &&
            buf[0] === CLASS_BYTE &&
            buf[1] === 0x0a &&
            buf[10] === 0xda
        ) {
            this.log('DRYER CATALOG:', buf.toString('hex').toUpperCase())
            return
        }

        if (buf.length >= 2 && buf[0] === CLASS_BYTE) {
            this.log('DRYER UNKNOWN MESSAGE:', buf.toString('hex').toUpperCase())
        }
    }

    /*
     * Archived DLEX5500V research:
     *
     * Temperature:
     *   0x01 Low, 0x02 Medium Low, 0x03 Medium,
     *   0x04 Medium High, 0x05 High.
     *
     * Dry level:
     *   0x01 Damp, 0x02 Less, 0x03 Normal,
     *   0x04 More, 0x05 Very.
     *
     * Options:
     *   Byte 24, bit 1: Low Static
     *   Byte 24, bit 3: Wrinkle Care
     *   Byte 25, bit 2: Steam
     *   Byte 25, bit 7: Energy Saver
     *
     * Drum light and other message types are not decoded.
     *
     * Heartbeat:
     *   Repeated EB records observed during operation.
     *   A counter elsewhere in the record increments.
     *
     * Completion:
     *   State 0x04 observed.
     *
     * Energy:
     *   No confirmed energy field or unit.
     *
     * These mappings are model-specific and intentionally inactive.
     */
}
