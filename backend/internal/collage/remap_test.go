package collage

import (
	"testing"

	"collageomat/internal/jsoncol"
)

// The documents belong to the frontend, so any JSON is possible at the path of
// a photo id.
func TestRemapPhotoIDs(t *testing.T) {
	t.Parallel()
	ids := map[uint]uint{1: 100, 2: 200}
	tests := map[string]struct{ in, want string }{
		"known id":          {`{"center":{"centerPhotoId":1}}`, `{"center":{"centerPhotoId":100}}`},
		"unknown id":        {`{"center":{"centerPhotoId":3}}`, `{"center":{"centerPhotoId":null}}`},
		"negative number":   {`{"center":{"centerPhotoId":-1}}`, `{"center":{"centerPhotoId":null}}`},
		"fraction":          {`{"center":{"centerPhotoId":1.5}}`, `{"center":{"centerPhotoId":null}}`},
		"huge number":       {`{"center":{"centerPhotoId":1e999}}`, `{"center":{"centerPhotoId":null}}`},
		"null":              {`{"center":{"centerPhotoId":null}}`, `{"center":{"centerPhotoId":null}}`},
		"string":            {`{"center":{"centerPhotoId":"1"}}`, `{"center":{"centerPhotoId":"1"}}`},
		"parent is null":    {`{"center":null}`, `{"center":null}`},
		"parent is a list":  {`{"center":[{"centerPhotoId":1}]}`, `{"center":[{"centerPhotoId":1}]}`},
		"id at other place": {`{"centerPhotoId":1,"center":{}}`, `{"centerPhotoId":1,"center":{}}`},
		"no id":             {`{ "a" : 1.10 }`, `{ "a" : 1.10 }`},
		"other values stay": {
			`{"a":12345678901234567890,"background":{"image":{"photoId":2,"x":1.10}}}`,
			`{"a":12345678901234567890,"background":{"image":{"photoId":200,"x":1.10}}}`,
		},
	}
	for name, tt := range tests {
		t.Run(name, func(t *testing.T) {
			got, changed, err := remapPhotoIDs(jsoncol.JSON(tt.in), settingsPhotoIDPaths, ids)
			if err != nil {
				t.Fatal(err)
			}
			if string(got) != tt.want || changed != (tt.in != tt.want) {
				t.Errorf("got %s (changed %v), want %s", got, changed, tt.want)
			}
		})
	}
}
