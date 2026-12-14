package standby_source

import (
	"chain"
	"chain/banker"
	"strings"
	"testing"
	"time"
)

func refusal(t *testing.T, f func()) {
	t.Helper()
	if revive(f) == nil {
		t.Fatal("expected source refusal")
	}
}
func TestRewardPoolAcceptsRealFunding(cur realm, t *testing.T) {
	user := address("g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5")
	testing.SetRealm(testing.NewUserRealm(user))
	testing.SetOriginSend(chain.Coins{{Denom: "ugnot", Amount: 20000000}})
	testing.IssueCoins(chain.PackageAddress("gno.land/r/standby_source"), chain.Coins{{Denom: "ugnot", Amount: 20000000}})
	FundRewards(cross(cur), 20000000)
	state := Render("state")
	if !strings.Contains(state, `"sourcePath":"gno.land/r/standby_source"`) || !strings.Contains(state, `"bankBalance":"20000000"`) {
		t.Fatal("source identity must report its actual funded bank: " + state)
	}
	if !strings.Contains(Render("state"), `"rewardPool":"20000000"`) {
		t.Fatal(Render("state"))
	}
	release := time.Now().Unix() + 100
	refusal(t, func() { Create(cross(cur), "unauthorized", 40000000, release) })
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/standby"))
	refusal(t, func() { Create(cross(cur), "unfunded", 40000000, release) })
	testing.IssueCoins(chain.PackageAddress("gno.land/r/standby_source"), chain.Coins{{Denom: "ugnot", Amount: 40000000}})
	Create(cross(cur), "fixed", 40000000, release)
	refusal(t, func() { Create(cross(cur), "fixed", 40000000, release) })
	refusal(t, func() { Collect(cross(cur), "fixed") })
	ctx := testing.GetContext()
	ctx.Time = time.Unix(release+1, 0)
	testing.SetContext(ctx)
	testing.SetRealm(testing.NewUserRealm(user))
	refusal(t, func() { Collect(cross(cur), "fixed") })
	testing.SetRealm(testing.NewCodeRealm("gno.land/r/standby"))
	reward := Collect(cross(cur), "fixed")
	if reward != 2000000 {
		t.Fatal("fixture reward must be2GNOT")
	}
	if banker.NewReadonlyBanker().GetCoin(chain.PackageAddress("gno.land/r/standby"), "ugnot") != 42000000 {
		t.Fatal("source failed native principal+reward payout")
	}
	refusal(t, func() { Collect(cross(cur), "fixed") })
	if !strings.Contains(Render("state"), `"collected":true`) {
		t.Fatal(Render("state"))
	}
}
