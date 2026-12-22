//go:build !unix

package index

// openFlags has no meaning on this system: the plain-file check after the open stands alone.
const openFlags = 0
