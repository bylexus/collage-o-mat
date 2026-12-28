package contact

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	mathrand "math/rand/v2"
	"sync"
	"time"

	altcha "github.com/altcha-org/altcha-lib-go/v2"
)

// Difficulty of the proof of work. The browser derives keys with the counter
// values 0, 1, 2, ... until it finds the secret counter, so it needs
// powMinCounter to powMaxCounter derivations of powCost PBKDF2 iterations
// (the recommended values of the ALTCHA library). WebCrypto on a fast laptop
// does about 6000 of them per second (all cores): about 1-2 s; a slower
// device needs some seconds. The server needs only one derivation (below
// 1 ms) to make a challenge and one to check a solution.
const (
	powAlgorithm  = "PBKDF2/SHA-256"
	powCost       = 5000
	powKeyLength  = 32
	powMinCounter = 5000
	powMaxCounter = 10000
)

const (
	// challengeLifetime is the time to solve the challenge and to send the
	// form.
	challengeLifetime = 20 * time.Minute
	// usedGrace keeps a used challenge a little longer than its lifetime,
	// so that it cannot be forgotten between the expiry check and the
	// check for reuse of a parallel request.
	usedGrace = time.Minute
	// usedPruneInterval is the minimum time between two removals of
	// expired used challenges.
	usedPruneInterval = time.Minute
	// maxSolutionSize is the maximum size of the Base64 payload; the
	// widget sends less than 1 KiB.
	maxSolutionSize = 4096
)

// captcha makes and checks ALTCHA challenges. Each challenge is valid once.
// It is safe for concurrent use. The state is lost on restart, and so is the
// key: old solutions are not valid after a restart.
type captcha struct {
	now       func() time.Time
	key       string // HMAC key of the challenge signature
	deriveKey altcha.DeriveKeyFunc

	mu        sync.Mutex
	used      map[string]time.Time // nonce of a used challenge → time to forget it
	nextPrune time.Time
}

func newCaptcha(now func() time.Time) *captcha {
	key := make([]byte, 32)
	_, _ = rand.Read(key) // never fails (see crypto/rand)
	return &captcha{
		now:       now,
		key:       string(key),
		deriveKey: altcha.DeriveKeyPBKDF2(),
		used:      make(map[string]time.Time),
	}
}

// challenge returns a new signed challenge.
func (c *captcha) challenge() (altcha.Challenge, error) {
	counter := powMinCounter + mathrand.IntN(powMaxCounter-powMinCounter)
	expiresAt := c.now().Add(challengeLifetime)
	return altcha.CreateChallenge(altcha.CreateChallengeOptions{
		Algorithm:           powAlgorithm,
		Cost:                powCost,
		KeyLength:           powKeyLength,
		Counter:             &counter,
		DeriveKey:           c.deriveKey,
		ExpiresAt:           &expiresAt,
		HMACSignatureSecret: c.key,
	})
}

// redeem reports whether solution (the Base64 payload of the widget) solves
// a challenge of this server that is not expired and not used, and marks the
// challenge as used.
func (c *captcha) redeem(solution string) bool {
	if solution == "" || len(solution) > maxSolutionSize {
		return false
	}
	raw, err := base64.StdEncoding.DecodeString(solution)
	if err != nil {
		return false
	}
	var payload altcha.Payload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return false
	}
	// VerifySolution derives a key only after it has checked the signature,
	// which covers all parameters: a client cannot choose the cost or the
	// key length. An error comes only from malformed input. err == nil does
	// not mean "verified".
	result, err := altcha.VerifySolution(altcha.VerifySolutionOptions{
		Challenge:           payload.Challenge,
		Solution:            payload.Solution,
		DeriveKey:           c.deriveKey,
		HMACSignatureSecret: c.key,
	})
	if err != nil || !result.Verified {
		return false
	}
	// The nonce is random per challenge and signed as a string, so the
	// client cannot send a variant of it (e.g. upper-case hex).
	params := payload.Challenge.Parameters
	return c.markUsed(params.Nonce, time.Unix(params.ExpiresAt, 0).Add(usedGrace))
}

// markUsed marks the challenge as used until the given time. It returns false
// if the challenge is already used.
func (c *captcha) markUsed(nonce string, until time.Time) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	if !now.Before(c.nextPrune) {
		c.nextPrune = now.Add(usedPruneInterval)
		for n, t := range c.used {
			if now.After(t) {
				delete(c.used, n)
			}
		}
	}
	if _, ok := c.used[nonce]; ok {
		return false
	}
	c.used[nonce] = until
	return true
}
