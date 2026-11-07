package main

import "testing"

func TestDefaultNodeID(t *testing.T) {
	cases := []struct{ host, env, want string }{
		{"gw-node-1", "", "gw-node-1-abcd"},
		{"(none)", "", "gw-abcd"},
		{"(none)", "pod-7f9c", "pod-7f9c-abcd"},
		{"", "", "gw-abcd"},
		{"localhost", "", "gw-abcd"},
		{"box.example.internal", "", "box-abcd"},
	}
	for _, c := range cases {
		if got := defaultNodeID(c.host, c.env, "abcd"); got != c.want {
			t.Errorf("defaultNodeID(%q, %q) = %q, want %q", c.host, c.env, got, c.want)
		}
	}
}
