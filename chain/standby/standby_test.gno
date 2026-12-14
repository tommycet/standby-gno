package standby

import (
	"chain"
	"chain/banker"
	"strings"
	"testing"
	"time"

	source "gno.land/r/standby_source"
)

// Refusal assertions observe public errors and state. They do not claim native transaction rollback.
func refuses(t *testing.T, expected string, f func()) {
	t.Helper()
	v := revive(f)
	if v == nil {
		t.Fatal("expected refusal: " + expected)
	}
	if text, ok := v.(string); ok {
		if text != expected {
			t.Fatal("wrong refusal: " + text)
		}
	} else {
		t.Fatal("unexpected nonstring refusal")
	}
}
func envelope(amount int64, where string) {
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: amount}})
	testing.IssueCoins(chain.PackageAddress(where), chain.Coins{{Denom: "ugnot", Amount: amount}})
}
func at(unix int64) {
	ctx := testing.GetContext()
	ctx.Time = time.Unix(unix, 0)
	testing.SetContext(ctx)
}

type authorizationFixture struct {
	now                           int64
	mara, alice, bob, outsider    address
	later, first, second, batchID string
	observed                      []address
}

func newAuthorizationFixture(cur realm) authorizationFixture {
	f := authorizationFixture{
		now:      time.Now().Unix(),
		mara:     address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5"),
		alice:    address("g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj"),
		bob:      address("g1f4v282mwyhu29afke4vq5r2xzcm6z3ftnugcnv"),
		outsider: chain.PackageAddress("gno.land/r/outsider_wallet"),
	}
	f.observed = []address{f.mara, f.alice, f.bob, f.outsider,
		testing.GetContext().OriginCaller,
		chain.PackageAddress("gno.land/r/standby"),
		chain.PackageAddress("gno.land/r/standby_source"),
		chain.PackageAddress("gno.land/r/standby_intermediary")}
	testing.SetRealm(testing.NewUserRealm(f.mara))
	envelope(20000000, "gno.land/r/standby_source")
	source.FundRewards(cross(cur), 20000000)
	envelope(100000000, "gno.land/r/standby")
	f.later = Originate(cross(cur), 100000000, f.now+1000)
	testing.SetRealm(testing.NewUserRealm(f.alice))
	envelope(40000000, "gno.land/r/standby")
	f.first = Originate(cross(cur), 40000000, f.now+100)
	testing.SetRealm(testing.NewUserRealm(f.bob))
	envelope(30000000, "gno.land/r/standby")
	f.second = Originate(cross(cur), 30000000, f.now+100)
	testing.SetRealm(testing.NewUserRealm(f.mara))
	testing.SetOriginSend(nil)
	f.batchID = Propose(cross(cur), f.later, f.first, f.second, 40000000, 25000000, 900000, 600000, 100000, f.now+90)
	return f
}

func observedBalances(accounts []address) []int64 {
	balances := make([]int64, len(accounts))
	for i, account := range accounts {
		balances[i] = banker.NewReadonlyBanker().GetCoin(account, "ugnot")
	}
	return balances
}

// These are observations around revive, not proof of whole-transaction rollback.
func refusesWithUnchangedAuthorization(t *testing.T, expected string, accounts []address, call func()) {
	t.Helper()
	exchangeBefore, sourceBefore := Render("state"), source.Render("state")
	balances := observedBalances(accounts)
	refuses(t, expected, call)
	if Render("state") != exchangeBefore || source.Render("state") != sourceBefore {
		t.Fatal("refusal changed public rights, grants or source state")
	}
	for i, balance := range observedBalances(accounts) {
		if balance != balances[i] {
			t.Fatal("refusal changed observed bank balances")
		}
	}
}

func testIntermediaryRealmCannotUseExchange(cur realm, t *testing.T) {
	for _, operation := range []string{"Originate", "Propose", "Authorize", "Revoke", "Execute", "ClaimPrincipal", "ClaimReward"} {
		t.Run(operation, func(cur realm, t *testing.T) {
			f := newAuthorizationFixture(cur)
			for _, party := range []address{f.mara, f.alice, f.bob} {
				testing.SetRealm(testing.NewUserRealm(party))
				Authorize(cross(cur), f.batchID)
			}
			testing.SetRealm(testing.NewUserRealm(f.mara))
			if operation == "ClaimPrincipal" || operation == "ClaimReward" {
				envelope(1600000, "gno.land/r/standby")
				Execute(cross(cur), f.batchID, 100000)
				at(f.now + 101)
				if operation == "ClaimReward" {
					testing.SetRealm(testing.NewUserRealm(f.mara))
					ClaimPrincipal(cross(cur), f.first)
					testing.SetRealm(testing.NewUserRealm(f.alice))
				}
			}
			testing.SetOriginSend(nil)
			if operation == "Originate" {
				envelope(1000000, "gno.land/r/standby")
			}
			if operation == "Execute" {
				envelope(1600000, "gno.land/r/standby")
			}
			testing.SetRealm(testing.NewCodeRealm("gno.land/r/standby_intermediary"))
			call := func() {
				switch operation {
				case "Originate":
					Originate(cross(cur), 1000000, f.now+1000)
				case "Propose":
					Propose(cross(cur), f.later, f.first, f.second, 40000000, 25000000, 900000, 600000, 100000, f.now+90)
				case "Authorize":
					Authorize(cross(cur), f.batchID)
				case "Revoke":
					Revoke(cross(cur), f.batchID)
				case "Execute":
					Execute(cross(cur), f.batchID, 100000)
				case "ClaimPrincipal":
					ClaimPrincipal(cross(cur), f.first)
				case "ClaimReward":
					ClaimReward(cross(cur), f.first)
				}
			}
			refusesWithUnchangedAuthorization(t, "direct wallet call required", f.observed, call)
			party := f.mara
			if operation == "ClaimReward" {
				party = f.alice
			}
			testing.SetRealm(testing.NewUserRealm(party))
			call() // The same operation and arguments work for the direct participant.
		})
	}
}

func testOutsiderCannotAuthorize(cur realm, t *testing.T) {
	f := newAuthorizationFixture(cur)
	testing.SetRealm(testing.NewUserRealm(f.outsider))
	refusesWithUnchangedAuthorization(t, "not a participant", f.observed, func() { Authorize(cross(cur), f.batchID) })
	testing.SetRealm(testing.NewUserRealm(f.alice))
	before := Render("state")
	Authorize(cross(cur), f.batchID)
	if Render("state") == before || !strings.Contains(Render("state"), `"authorized":["`+f.alice.String()+`"]`) {
		t.Fatal("direct participant could not grant authorization")
	}
}

func testOutsiderCannotRevoke(cur realm, t *testing.T) {
	f := newAuthorizationFixture(cur)
	testing.SetRealm(testing.NewUserRealm(f.alice))
	Authorize(cross(cur), f.batchID)
	testing.SetRealm(testing.NewUserRealm(f.outsider))
	refusesWithUnchangedAuthorization(t, "not a participant", f.observed, func() { Revoke(cross(cur), f.batchID) })
	testing.SetRealm(testing.NewUserRealm(f.alice))
	before := Render("state")
	Revoke(cross(cur), f.batchID)
	if Render("state") == before || !strings.Contains(Render("state"), `"authorized":[]`) {
		t.Fatal("direct participant could not revoke authorization")
	}
}

func testOutsiderCannotExecuteCompleteGrants(cur realm, t *testing.T) {
	f := newAuthorizationFixture(cur)
	if f.outsider == f.mara || f.outsider == f.alice || f.outsider == f.bob {
		t.Fatal("outsider must be a fourth wallet")
	}
	for _, party := range []address{f.mara, f.alice, f.bob} {
		testing.SetRealm(testing.NewUserRealm(party))
		Authorize(cross(cur), f.batchID)
	}
	grants := `"authorized":["` + f.mara.String() + `","` + f.alice.String() + `","` + f.bob.String() + `"],"settled":false}]}`
	if !strings.HasSuffix(Render("state"), grants) || time.Now().Unix() >= f.now+90 {
		t.Fatal("outsider execution requires complete unexpired grants")
	}
	testing.SetRealm(testing.NewUserRealm(f.outsider))
	// SetOriginSend describes payment; IssueCoins supplies the test bank separately.
	// Snapshot after that setup: revive does not roll back transactions or funding.
	envelope(1600000, "gno.land/r/standby")
	refusesWithUnchangedAuthorization(t, "payer only", f.observed, func() { Execute(cross(cur), f.batchID, 100000) })

	// Reuse the same funded envelope and batch, changing only the direct wallet.
	testing.SetRealm(testing.NewUserRealm(f.mara))
	before := observedBalances([]address{f.alice, f.bob, feeRecipient, chain.PackageAddress("gno.land/r/standby")})
	Execute(cross(cur), f.batchID, 100000)
	after := observedBalances([]address{f.alice, f.bob, feeRecipient, chain.PackageAddress("gno.land/r/standby")})
	if after[0]-before[0] != 900000 || after[1]-before[1] != 600000 || after[2]-before[2] != 100000 || before[3]-after[3] != 1600000 {
		t.Fatal("same-batch direct payer did not pay exact compensation and fee")
	}
	if !strings.HasSuffix(Render("state"), `"authorized":[],"settled":true}]}`) {
		t.Fatal("same-batch direct payer did not settle and consume grants")
	}
	refusesWithUnchangedAuthorization(t, "batch already settled", f.observed, func() { Execute(cross(cur), f.batchID, 100000) })
}

func testExpiredExecuteRefusesCompleteGrants(cur realm, t *testing.T) {
	f := newAuthorizationFixture(cur)
	testing.SetRealm(testing.NewUserRealm(f.mara))
	control := Propose(cross(cur), f.later, f.first, f.second, 40000000, 25000000, 900000, 600000, 100000, f.now+95)
	for _, party := range []address{f.mara, f.alice, f.bob} {
		testing.SetRealm(testing.NewUserRealm(party))
		Authorize(cross(cur), f.batchID)
		Authorize(cross(cur), control)
	}
	testing.SetRealm(testing.NewUserRealm(f.mara))
	envelope(1600000, "gno.land/r/standby")
	for _, timestamp := range []int64{f.now + 90, f.now + 91} {
		at(timestamp)
		testing.SetRealm(testing.NewUserRealm(f.mara))
		refusesWithUnchangedAuthorization(t, "batch expired", f.observed, func() { Execute(cross(cur), f.batchID, 100000) })
	}
	before := observedBalances([]address{f.alice, f.bob})
	Execute(cross(cur), control, 100000)
	after := observedBalances([]address{f.alice, f.bob})
	if after[0]-before[0] != 900000 || after[1]-before[1] != 600000 || !strings.Contains(Render("state"), `"authorized":[],"settled":true`) {
		t.Fatal("unexpired direct settlement control did not pay and consume grants")
	}
}

func TestCompleteExchangePaysMaraAndRetainsAliceReward(cur realm, t *testing.T) {
	mara := address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
	alice := address("g1us8428u2a5satrlxzagqqa5m6vmuze025anjlj")
	bob := address("g1f4v282mwyhu29afke4vq5r2xzcm6z3ftnugcnv")
	now := time.Now().Unix()
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	envelope(20000000, "gno.land/r/standby_source")
	source.FundRewards(cross(cur), 20000000)
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	envelope(100000000, "gno.land/r/standby")
	later := Originate(cross(cur), 100000000, now+1000)
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(nil)
	envelope(40000000, "gno.land/r/standby")
	first := Originate(cross(cur), 40000000, now+100)
	if !strings.Contains(Render("state"), `"sourceId":"`+first+`","beneficiary":"`+alice.String()+`","principal":"40000000"`) {
		t.Fatal(Render("state"))
	}
	testing.SetRealm(testing.NewUserRealm(bob))
	testing.SetOriginSend(nil)
	envelope(30000000, "gno.land/r/standby")
	second := Originate(cross(cur), 30000000, now+100)
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	batchID := Propose(cross(cur), later, first, second, 40000000, 25000000, 900000, 600000, 100000, now+90)
	Authorize(cross(cur), batchID)
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(nil)
	Authorize(cross(cur), batchID)
	testing.SetRealm(testing.NewUserRealm(bob))
	testing.SetOriginSend(nil)
	Authorize(cross(cur), batchID)
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 1600000}})
	before := Render("state")
	refuses(t, "exact accepted fee required", func() { Execute(cross(cur), batchID, 100001) })
	if Render("state") != before {
		t.Fatal("fee refusal changed rights or grants")
	}
	envelope(1600000, "gno.land/r/standby")
	Execute(cross(cur), batchID, 100000)
	refuses(t, "batch already settled", func() { Execute(cross(cur), batchID, 100000) })
	// Before release, claimant has valid rights but cannot collect.
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	refuses(t, "source not mature", func() { ClaimPrincipal(cross(cur), first+","+second) })
	at(now + 100)
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	refuses(t, "source not mature", func() { ClaimPrincipal(cross(cur), first) })
	at(now + 101)
	// Alice sold every early principal right. Maturity alone cannot fund her reward.
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(nil)
	before = Render("state")
	sourceBefore := source.Render("state")
	aliceBefore := banker.NewReadonlyBanker().GetCoin(alice, "ugnot")
	exchangeBefore := banker.NewReadonlyBanker().GetCoin(chain.PackageAddress("gno.land/r/standby"), "ugnot")
	sourceBalanceBefore := banker.NewReadonlyBanker().GetCoin(chain.PackageAddress("gno.land/r/standby_source"), "ugnot")
	refuses(t, "no unpaid principal", func() { ClaimPrincipal(cross(cur), first) })
	refuses(t, "no funded reward credit", func() { ClaimReward(cross(cur), first) })
	if Render("state") != before || source.Render("state") != sourceBefore {
		t.Fatal("zero-principal beneficiary collected source or created reward credit")
	}
	if banker.NewReadonlyBanker().GetCoin(alice, "ugnot") != aliceBefore || banker.NewReadonlyBanker().GetCoin(chain.PackageAddress("gno.land/r/standby"), "ugnot") != exchangeBefore || banker.NewReadonlyBanker().GetCoin(chain.PackageAddress("gno.land/r/standby_source"), "ugnot") != sourceBalanceBefore {
		t.Fatal("zero-principal refusal changed observed bank balances")
	}
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	balance := banker.NewReadonlyBanker().GetCoin(mara, "ugnot")
	ClaimPrincipal(cross(cur), first+","+second)
	if banker.NewReadonlyBanker().GetCoin(mara, "ugnot")-balance != 65000000 {
		t.Fatal("Mara did not receive65GNOT")
	}
	s := Render("state")
	if !strings.Contains(s, `"bankBalance":"8500000"`) || banker.NewReadonlyBanker().GetCoin(chain.PackageAddress("gno.land/r/standby"), "ugnot") != 8500000 {
		t.Fatal("exchange identity must report its actual funded bank: " + s)
	}
	if !strings.Contains(s, `"reserve":"5000000"`) || !strings.Contains(s, `"rewardCredit":"2000000"`) || !strings.Contains(s, `"amount":"35000000"`) {
		t.Fatal(s)
	}
	refuses(t, "no unpaid principal", func() { ClaimPrincipal(cross(cur), first) })
	testing.SetRealm(testing.NewUserRealm(bob))
	testing.SetOriginSend(nil)
	refuses(t, "original reward beneficiary only", func() { ClaimReward(cross(cur), first) })
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(nil)
	balance = banker.NewReadonlyBanker().GetCoin(alice, "ugnot")
	ClaimReward(cross(cur), first)
	if banker.NewReadonlyBanker().GetCoin(alice, "ugnot")-balance != 2000000 {
		t.Fatal("Alice funded reward missing")
	}
	refuses(t, "no funded reward credit", func() { ClaimReward(cross(cur), first) })
	s = Render("state")
	if !strings.Contains(s, `"rewardPaid":"2000000"`) {
		t.Fatal(s)
	}
	// Bob can withdraw his isolated residual without recollecting either source.
	testing.SetRealm(testing.NewUserRealm(bob))
	testing.SetOriginSend(nil)
	balance = banker.NewReadonlyBanker().GetCoin(bob, "ugnot")
	ClaimPrincipal(cross(cur), second)
	if banker.NewReadonlyBanker().GetCoin(bob, "ugnot")-balance != 5000000 {
		t.Fatal("Bob reserve missing")
	}
	// Fresh proof fixture: revocation, exact envelope and revision-bound grants.
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	envelope(100000000, "gno.land/r/standby")
	pl := Originate(cross(cur), 100000000, now+2000)
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(nil)
	envelope(40000000, "gno.land/r/standby")
	pf := Originate(cross(cur), 40000000, now+600)
	testing.SetRealm(testing.NewUserRealm(bob))
	testing.SetOriginSend(nil)
	envelope(30000000, "gno.land/r/standby")
	ps := Originate(cross(cur), 30000000, now+600)
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	refuses(t, "distinct deposits required", func() { Propose(cross(cur), pl, pf, pf, 40000000, 25000000, 900000, 600000, 100000, now+500) })
	// Each amount is valid; only the sum exceeds the accepted funding cap.
	before = Render("state")
	refuses(t, "amount out of bounds", func() {
		Propose(cross(cur), pl, pf, ps, 40000000, 25000000, 1000000000000000, 1000000000000000, 100000, now+500)
	})
	if Render("state") != before {
		t.Fatal("rejected compensation budget created a batch")
	}
	proof := Propose(cross(cur), pl, pf, ps, 40000000, 25000000, 900000, 600000, 100000, now+500)
	stale := Propose(cross(cur), pl, pf, ps, 40000000, 25000000, 900000, 600000, 100000, now+500)
	expiring := Propose(cross(cur), pl, pf, ps, 40000000, 25000000, 900000, 600000, 100000, now+102)
	Authorize(cross(cur), proof)
	Authorize(cross(cur), stale)
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(nil)
	refuses(t, "payer only", func() { Execute(cross(cur), proof, 100000) })
	Authorize(cross(cur), proof)
	Authorize(cross(cur), stale)
	Revoke(cross(cur), proof)
	testing.SetRealm(testing.NewUserRealm(bob))
	testing.SetOriginSend(nil)
	Authorize(cross(cur), proof)
	Authorize(cross(cur), stale)
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	refuses(t, "complete authorization required", func() { Execute(cross(cur), proof, 100000) })
	testing.SetRealm(testing.NewUserRealm(alice))
	testing.SetOriginSend(nil)
	Authorize(cross(cur), proof)
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	refuses(t, "exact funding required", func() { Execute(cross(cur), proof, 100000) })
	before = Render("state")
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 1600000}})
	refuses(t, "exact accepted fee required", func() { Execute(cross(cur), proof, 100001) })
	if Render("state") != before {
		t.Fatal("proof fee refusal mutated application")
	}
	envelope(1600000, "gno.land/r/standby")
	Execute(cross(cur), proof, 100000)
	refuses(t, "source revision changed", func() { Execute(cross(cur), stale, 100000) })
	at(now + 103)
	testing.SetRealm(testing.NewUserRealm(mara))
	testing.SetOriginSend(nil)
	refuses(t, "batch expired", func() { Authorize(cross(cur), expiring) })

	t.Run("IntermediaryRealm", testIntermediaryRealmCannotUseExchange)
	t.Run("OutsiderAuthorize", testOutsiderCannotAuthorize)
	t.Run("OutsiderRevoke", testOutsiderCannotRevoke)
	t.Run("OutsiderExecute", testOutsiderCannotExecuteCompleteGrants)
	t.Run("ExpiredExecute", testExpiredExecuteRefusesCompleteGrants)
}
