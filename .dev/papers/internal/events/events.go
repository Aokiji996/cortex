// Package events carries the service's changes to whoever listens on GET /v1/papers/stream:
// papers.changed from the index, and the events of later parts beside it.
package events

import "sync"

type Event struct {
	Name string
	Data any
}

// Hub hands each event to every listener. A listener that falls behind is let go: its channel
// closes, and it connects again and reads the lists.
type Hub struct {
	mu   sync.Mutex
	subs map[chan Event]struct{}
}

const backlog = 64

func (h *Hub) Emit(name string, data any) {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs {
		select {
		case ch <- Event{name, data}:
		default:
			delete(h.subs, ch)
			close(ch)
		}
	}
}

// Subscribe answers the channel of events and the call that ends the subscription.
func (h *Hub) Subscribe() (<-chan Event, func()) {
	ch := make(chan Event, backlog)
	h.mu.Lock()
	if h.subs == nil {
		h.subs = map[chan Event]struct{}{}
	}
	h.subs[ch] = struct{}{}
	h.mu.Unlock()
	var once sync.Once
	return ch, func() {
		once.Do(func() {
			h.mu.Lock()
			defer h.mu.Unlock()
			if _, ok := h.subs[ch]; ok {
				delete(h.subs, ch)
				close(ch)
			}
		})
	}
}
