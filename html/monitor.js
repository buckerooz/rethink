
document.addEventListener('DOMContentLoaded', function () {})

let ws
let reconnectTimer

get('device_id').innerText = new URLSearchParams(window.location.search).get('id')
get('device_status').innerText = 'Waiting for rethink connection...'

// Keep the original messages so toggling deduplication never loses data.
const messageHistory = []

// The socket lives at /device, a sibling of this page.
function deviceSocketUrl() {
    const url = new URL('device', window.location.href)
    url.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    url.search = window.location.search
    return url
}

// As on the panel: first retry near-immediately, back off only if that fails too.
let retryDelay = 250

function connect() {
    clearTimeout(reconnectTimer)
    if (ws) {
        ws.onclose = ws.onopen = ws.onmessage = null
        try {
            ws.close()
        } catch {}
    }
    ws = new WebSocket(deviceSocketUrl())

    ws.onclose = () => {
        reconnectTimer = setTimeout(connect, retryDelay)
        retryDelay = 5000
        get('device_status').innerText = 'Waiting for rethink connection...'
    }

    ws.onopen = () => {
        retryDelay = 250
        get('device_status').innerText = 'offline'
    }

    ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
            const json = JSON.parse(ev.data)

            if (json.rx) {
                const message = recordMessage('rx', json.rx, json.injected, json.type)
                if (json.type === 'packet') {
                    message.onClick = () => {
                        get('send2').value = json.rx
                        M.updateTextFields()
                    }
                }
            }

            if (json.tx) {
                const message = recordMessage('tx', json.tx, json.injected, json.type)
                if (json.type === 'packet') {
                    message.onClick = () => {
                        get('send1').value = json.tx
                        M.updateTextFields()
                    }
                }
            }

            if (json.status) {
                get('device_status').innerText = json.status
                if (json.status === 'online') {
                    get('btn_send1').disabled = false
                    get('btn_send1').onclick = () => {
                        let cmd = get('send1').value
                        if (cmd[0] === '{') cmd = JSON.parse(cmd)

                        ws.send(JSON.stringify({ sendToDevice: cmd }))
                    }

                    get('btn_send2').disabled = false
                    get('btn_send2').onclick = () => {
                        ws.send(JSON.stringify({ sendFromDevice: get('send2').value }))
                    }
                } else {
                    get('btn_send1').disabled = true
                    get('btn_send2').disabled = true
                }
            }

            if (json.meta) {
                get('device_model').innerText = json.meta.modelId
            }
        }
    }
}

// Store each received message with its original timestamp.
function recordMessage(direction, payload, injected, type) {
    const message = {
        direction,
        payload,
        injected: !!injected,
        type: type || '',
        timestamp: new Date(),
        onClick: null,
    }

    messageHistory.push(message)
    renderMessages()

    return message
}

// Generate a stable key for messages that are safe to group together.
function messageKey(message) {
    return JSON.stringify([
        message.direction,
        message.payload,
        message.injected,
        message.type,
    ])
}

// Render the message history according to the selected display mode.
function renderMessages() {
    const messages = get('messages')
    const shouldScroll = get('autoscroll').checked

    messages.replaceChildren()

    if (get('deduplicate').checked) {
        const groups = new Map()

        for (const message of messageHistory) {
            const key = messageKey(message)

            if (!groups.has(key)) {
                groups.set(key, {
                    first: message,
                    last: message,
                    count: 0,
                })
            }

            const group = groups.get(key)
            group.last = message
            group.count++
        }

        for (const group of groups.values()) {
            const div = createMessage(group.first)

            if (group.count > 1) {
                const count = document.createElement('span')
                count.classList.add('typeLabel')
                count.innerText = `${group.count} occurrences`
                div.appendChild(count)
            }
            
            const timestamp = document.createElement('span')
            timestamp.classList.add('timestamp')

            timestamp.innerText =
                group.count > 1
                    ? `${group.first.timestamp.toLocaleTimeString()} – ${group.last.timestamp.toLocaleTimeString()}`
                    : group.first.timestamp.toLocaleTimeString()

            div.appendChild(timestamp)

            messages.appendChild(div)
        }
    } else {
        for (const message of messageHistory) {
            messages.appendChild(createMessage(message))
        }
    }

    if (shouldScroll) messages.scrollTop = messages.scrollHeight
}

// Create a message element while preserving its original display behavior.
function createMessage(message) {
    const div = document.createElement('div')
    div.classList.add(message.direction, 'message')

    if (message.injected) div.classList.add('injected')

    div.innerText = message.payload

    if (message.type && message.type !== 'packet') {
        const typeLabel = document.createElement('span')
        typeLabel.innerText = message.type
        typeLabel.classList.add('typeLabel')
        div.appendChild(typeLabel)
    }

    // Keep the original timestamp for individual messages.
    if (!get('deduplicate').checked) {
        const timestamp = document.createElement('span')
        timestamp.innerText = message.timestamp.toLocaleTimeString()
        timestamp.classList.add('timestamp')
        div.appendChild(timestamp)
    }

    if (message.onClick) {
        div.onclick = message.onClick
    }

    return div
}

// Re-render immediately when the user changes display preferences.
get('deduplicate').addEventListener('change', renderMessages)

// Same as the panel, and for the same reason its readyState check had to go.
window.addEventListener('pageshow', (ev) => {
    if (ev.persisted) connect()
})

function get(id) {
    return document.getElementById(id)
}

connect()
