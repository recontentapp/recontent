import { AspectRatio } from '@/ui'

export function AspectRatioImage() {
  return (
    <div className="w-96">
      <AspectRatio ratio={16 / 9}>
        <img
          src="https://images.unsplash.com/photo-1506905925346-21bda4d32df4?w=800&q=80"
          alt="Mountains above a sea of clouds"
        />
      </AspectRatio>
    </div>
  )
}
