import { Swiper, SwiperSlide } from 'swiper/react';

// swiper styles
import 'swiper/css';
import 'swiper/css/pagination';
import 'swiper/css/navigation';
import './FlightCarousel.css';

// swiper required modules
import { Pagination, Navigation } from 'swiper/modules';

import FlightCard from './FlightCard';
import { Flight } from '../../Project';

import useWindowDimensions from '../../../../../hooks/useWindowDimensions';

function getSlidesPerView(width: number): number {
  if (width > 1920) {
    return 6;
  } else if (width > 1600 && width <= 1920) {
    return 5;
  } else if (width > 1280 && width <= 1600) {
    return 4;
  } else if (width > 980 && width <= 1280) {
    return 3;
  } else if (width > 768 && width <= 980) {
    return 2;
  } else {
    return 1;
  }
}

export default function FlightCarousel({ flights }: { flights: Flight[] }) {
  const { width } = useWindowDimensions();

  return (
    <Swiper
      slidesPerView={getSlidesPerView(width)}
      initialSlide={flights.length - 1}
      spaceBetween={30}
      // FlightCarousel.css draws the arrows; without addIcons: false, Swiper
      // would put its own arrow in each button as well
      navigation={{ addIcons: false }}
      pagination={{ clickable: true }}
      modules={[Pagination, Navigation]}
    >
      {flights.map((flight) => (
        <SwiperSlide key={flight.id}>
          <FlightCard flight={flight} />
        </SwiperSlide>
      ))}
    </Swiper>
  );
}
