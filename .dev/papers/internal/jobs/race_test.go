//go:build race

package jobs

// The race detector slows the store about tenfold: timings are not held to then.
const raceOn = true
